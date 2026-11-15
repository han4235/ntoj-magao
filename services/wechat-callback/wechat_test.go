package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

func testCfg(t *testing.T) (config, *store, *server) {
	t.Helper()
	dir := t.TempDir()
	cfg := config{
		Token:      "testtokenvalue",
		AESKey:     "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
		AppID:      "wx0000000000000000",
		ListenAddr: "127.0.0.1:0",
		MaxBody:    65536,
		Bridge:     strings.Repeat("a", 32),
		StorePath:  filepath.Join(dir, "bind.json"),
	}
	st, err := openStore(cfg.StorePath)
	if err != nil {
		t.Fatal(err)
	}
	s, err := newServer(cfg, st)
	if err != nil {
		t.Fatal(err)
	}
	return cfg, st, s
}

func TestSignatureAndAESRoundtrip(t *testing.T) {
	cfg, _, _ := testCfg(t)
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		t.Fatal(err)
	}
	plain := "<xml><Content><![CDATA[hello]]></Content></xml>"
	enc, err := encryptWechat(plain, cfg.AppID, key)
	if err != nil {
		t.Fatal(err)
	}
	got, err := decryptWechat(enc, cfg.AppID, key)
	if err != nil {
		t.Fatal(err)
	}
	if got != plain {
		t.Fatalf("roundtrip %q", got)
	}
	if !verifySignature(cfg.Token, "1", "2", sha1Hex(cfg.Token, "1", "2")) {
		t.Fatal("sig")
	}
}

func TestCallbackGET(t *testing.T) {
	cfg, _, s := testCfg(t)
	h := s.routes()
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/wechat/callback", nil))
	if rr.Code != 400 {
		t.Fatalf("empty %d", rr.Code)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/wechat/callback?signature=x&timestamp=1&nonce=2&echostr=e", nil))
	if rr.Code != 401 {
		t.Fatalf("bad %d", rr.Code)
	}
	sig := sha1Hex(cfg.Token, "1", "2")
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/wechat/callback?signature="+sig+"&timestamp=1&nonce=2&echostr=hello", nil))
	if rr.Code != 200 || rr.Body.String() != "hello" {
		t.Fatalf("echo %d %q", rr.Code, rr.Body.String())
	}
}

func TestBindFlowAndPersistence(t *testing.T) {
	cfg, _, s := testCfg(t)
	h := s.routes()

	mint := callBind(t, h, cfg, "mint", "system", 7)
	if mint.code != 200 || mint.resp.Status != "waiting" || !codeRe.MatchString(mint.resp.Code) {
		t.Fatalf("mint %+v", mint)
	}
	st := callBind(t, h, cfg, "status", "system", 7)
	if st.resp.Status != "waiting" || st.resp.Code != "" {
		t.Fatalf("status should hide code: %+v", st)
	}

	// simulate wechat
	postCode(t, h, cfg, "oTESTOPENID", mint.resp.Code)
	st = callBind(t, h, cfg, "status", "system", 7)
	if st.resp.Status != "pending" {
		t.Fatalf("pending %+v", st)
	}
	cf := callBind(t, h, cfg, "confirm", "system", 7)
	if cf.code != 200 || cf.resp.Status != "bound" {
		t.Fatalf("confirm %+v", cf)
	}

	// persist
	st2, err := openStore(cfg.StorePath)
	if err != nil {
		t.Fatal(err)
	}
	if findBinding(&st2.data, "system", 7) == nil {
		t.Fatal("not persisted")
	}

	// conflict: same openid, other uid
	mint2 := callBind(t, h, cfg, "mint", "system", 8)
	postCode(t, h, cfg, "oTESTOPENID", mint2.resp.Code)
	st = callBind(t, h, cfg, "status", "system", 8)
	if st.resp.Status != "conflict" {
		t.Fatalf("conflict status %+v", st)
	}
	cf = callBind(t, h, cfg, "confirm", "system", 8)
	if cf.code != 409 || cf.resp.Status != "conflict" {
		t.Fatalf("conflict confirm %+v", cf)
	}

	ub := callBind(t, h, cfg, "unbind", "system", 7)
	if ub.resp.Status != "unbound" {
		t.Fatalf("unbind %+v", ub)
	}
}

func TestBindAuth(t *testing.T) {
	cfg, _, s := testCfg(t)
	h := s.routes()
	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/internal/bind/status", strings.NewReader(`{"domain":"system","uid":1}`))
	h.ServeHTTP(rr, req)
	if rr.Code != 401 {
		t.Fatalf("unauth %d", rr.Code)
	}
	// bad hmac
	bad := cfg
	bad.Bridge = strings.Repeat("b", 32)
	got := callBind(t, h, bad, "status", "system", 1)
	if got.code != 401 {
		t.Fatalf("badsig %d", got.code)
	}
}

func TestCancelWaiting(t *testing.T) {
	cfg, _, s := testCfg(t)
	h := s.routes()
	callBind(t, h, cfg, "mint", "system", 9)
	c := callBind(t, h, cfg, "cancel", "system", 9)
	if c.resp.Status != "unbound" {
		t.Fatalf("%+v", c)
	}
}

func TestHealthAnd404(t *testing.T) {
	_, _, s := testCfg(t)
	h := s.routes()
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"configured":true`) {
		t.Fatalf("health %d %s", rr.Code, rr.Body.String())
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/no-such", nil))
	if rr.Code != 404 {
		t.Fatalf("404 %d", rr.Code)
	}
}

func TestSignBridgeMatchesNode(t *testing.T) {
	token := strings.Repeat("a", 32)
	body := `{"domain":"system","uid":7}`
	ts := int64(1700000000)
	nonce := "abc"
	got := signBridge(token, "POST", "/internal/bind/status", body, ts, nonce)
	sum := sha256.Sum256([]byte(body))
	msg := "POST\n/internal/bind/status\n1700000000\nabc\n" + hex.EncodeToString(sum[:])
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte(msg))
	want := hex.EncodeToString(mac.Sum(nil))
	if got != want {
		t.Fatalf("hmac")
	}
}

func TestStoreSurvivesRestart(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "bind.json")
	st, _ := openStore(path)
	_ = st.do(func(s *snapshot) error {
		s.Bindings = append(s.Bindings, binding{Domain: "system", UID: 1, OpenID: "o1", BoundAt: 1})
		return nil
	})
	st2, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if findBinding(&st2.data, "system", 1) == nil {
		raw, _ := os.ReadFile(path)
		t.Fatalf("missing %s", raw)
	}
}

type bindResult struct {
	code int
	resp bindResp
}

func callBind(t *testing.T, h http.Handler, cfg config, op, domain string, uid int64) bindResult {
	t.Helper()
	body := []byte(`{"domain":"` + domain + `","uid":` + strconv.FormatInt(uid, 10) + `}`)
	ts := time.Now().Unix()
	nonce := randomNonce()
	path := "/internal/bind/" + op
	sig := signBridge(cfg.Bridge, "POST", path, string(body), ts, nonce)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Bridge-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-Bridge-Nonce", nonce)
	req.Header.Set("X-Bridge-Signature", sig)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	var resp bindResp
	_ = json.Unmarshal(rr.Body.Bytes(), &resp)
	return bindResult{code: rr.Code, resp: resp}
}

func postCode(t *testing.T, h http.Handler, cfg config, openid, code string) {
	t.Helper()
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		t.Fatal(err)
	}
	inner := `<xml><ToUserName><![CDATA[gh]]></ToUserName><FromUserName><![CDATA[` + openid + `]]></FromUserName><CreateTime>1</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[` + code + `]]></Content></xml>`
	enc, err := encryptWechat(inner, cfg.AppID, key)
	if err != nil {
		t.Fatal(err)
	}
	postBody := []byte(`<xml><Encrypt><![CDATA[` + enc + `]]></Encrypt></xml>`)
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	nonce := "n" + ts
	msgSig := sha1Hex(cfg.Token, ts, nonce, enc)
	sign := sha1Hex(cfg.Token, ts, nonce)
	u := "/wechat/callback?signature=" + sign + "&timestamp=" + ts + "&nonce=" + nonce + "&msg_signature=" + msgSig + "&encrypt_type=aes"
	req := httptest.NewRequest(http.MethodPost, u, bytes.NewReader(postBody))
	req.Header.Set("Content-Type", "application/xml")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != 200 || rr.Body.String() != "success" {
		b, _ := io.ReadAll(rr.Body)
		t.Fatalf("post code %d %s", rr.Code, b)
	}
}

func TestOfficialPKCS7Block32Vectors(t *testing.T) {
	cfg, _, _ := testCfg(t)
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		t.Fatal(err)
	}
	rand16 := []byte("0123456789abcdef") // 16 bytes

	// AppID is 18 bytes; header is 16+4+18=38. A 6-byte msg => 44 bytes, 44%32=12, pad=20.
	// The previous AES-block unpad (pad>16 rejected) would fail this vector.
	msgPad20 := "hello!" // 6
	unpadded20 := 16 + 4 + len(msgPad20) + len(cfg.AppID)
	if unpadded20%wechatPKCS7Block != 12 {
		t.Fatalf("fixture math pad20: unpadded=%d", unpadded20)
	}
	enc20, err := encryptWechatWithRand(msgPad20, cfg.AppID, key, rand16)
	if err != nil {
		t.Fatal(err)
	}
	// Reconstruct padded plaintext length after official pad.
	raw20, err := decodeWechatBase64(enc20)
	if err != nil {
		t.Fatal(err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	pt := make([]byte, len(raw20))
	cipher.NewCBCDecrypter(block, key[:16]).CryptBlocks(pt, raw20)
	if int(pt[len(pt)-1]) != 20 {
		t.Fatalf("want pad=20 got %d", pt[len(pt)-1])
	}
	if _, err := pkcs7Unpad(pt, aes.BlockSize); err == nil {
		t.Fatal("old aes.BlockSize unpad should reject pad=20")
	}
	got, err := decryptWechat(enc20, cfg.AppID, key)
	if err != nil || got != msgPad20 {
		t.Fatalf("pad20 decrypt %q %v", got, err)
	}

	// unpadded % 32 == 0 => official pad=32 (full block).
	msgPad32 := strings.Repeat("x", 26) // 38+26=64, 64%32=0, pad=32
	unpadded32 := 16 + 4 + len(msgPad32) + len(cfg.AppID)
	if unpadded32%wechatPKCS7Block != 0 {
		t.Fatalf("fixture math pad32: unpadded=%d", unpadded32)
	}
	enc32, err := encryptWechatWithRand(msgPad32, cfg.AppID, key, rand16)
	if err != nil {
		t.Fatal(err)
	}
	raw32, err := decodeWechatBase64(enc32)
	if err != nil {
		t.Fatal(err)
	}
	pt32 := make([]byte, len(raw32))
	cipher.NewCBCDecrypter(block, key[:16]).CryptBlocks(pt32, raw32)
	if int(pt32[len(pt32)-1]) != 32 {
		t.Fatalf("want pad=32 got %d", pt32[len(pt32)-1])
	}
	if _, err := pkcs7Unpad(pt32, aes.BlockSize); err == nil {
		t.Fatal("old aes.BlockSize unpad should reject pad=32")
	}
	got, err = decryptWechat(enc32, cfg.AppID, key)
	if err != nil || got != msgPad32 {
		t.Fatalf("pad32 decrypt %q %v", got, err)
	}
}

func TestDecryptWhitespaceBase64AndAppID(t *testing.T) {
	cfg, _, _ := testCfg(t)
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		t.Fatal(err)
	}
	plain := "<xml><Content><![CDATA[hi]]></Content></xml>"
	enc, err := encryptWechat(plain, cfg.AppID, key)
	if err != nil {
		t.Fatal(err)
	}
	var wrapped strings.Builder
	for i, c := range enc {
		wrapped.WriteRune(c)
		if i%20 == 19 {
			wrapped.WriteString("\n ")
		}
	}
	got, err := decryptWechat(wrapped.String(), cfg.AppID, key)
	if err != nil || got != plain {
		t.Fatalf("whitespace b64 %q %v", got, err)
	}
	_, err = decryptWechat(enc, "wx1111111111111111", key)
	if err != errAppID {
		t.Fatalf("appid want errAppID got %v", err)
	}
}

func TestCallbackJSONEnvelopeAndReasonLog(t *testing.T) {
	cfg, _, s := testCfg(t)
	h := s.routes()
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		t.Fatal(err)
	}
	inner := `<xml><ToUserName><![CDATA[gh]]></ToUserName><FromUserName><![CDATA[oJSON]]></FromUserName><CreateTime>1</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[123456789012]]></Content></xml>`
	enc, err := encryptWechat(inner, cfg.AppID, key)
	if err != nil {
		t.Fatal(err)
	}
	// wrap base64 with newlines inside JSON
	var wrapped strings.Builder
	for i, c := range enc {
		wrapped.WriteRune(c)
		if i%40 == 39 {
			wrapped.WriteByte('\n')
		}
	}
	js, _ := json.Marshal(map[string]string{"ToUserName": "gh", "Encrypt": wrapped.String()})
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	nonce := "jn" + ts
	msgSig := sha1Hex(cfg.Token, ts, nonce, wrapped.String())
	// signature may also be over compact encrypt; handler accepts either
	sign := sha1Hex(cfg.Token, ts, nonce)
	u := "/wechat/callback?signature=" + sign + "&timestamp=" + ts + "&nonce=" + nonce + "&msg_signature=" + msgSig + "&encrypt_type=aes&openid=oJSON"
	req := httptest.NewRequest(http.MethodPost, u, bytes.NewReader(js))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != 200 || rr.Body.String() != "success" {
		t.Fatalf("json envelope %d %s", rr.Code, rr.Body.String())
	}

	// missing encrypt
	rr = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, u, strings.NewReader(`<xml><ToUserName><![CDATA[gh]]></ToUserName></xml>`))
	req.Header.Set("Content-Type", "application/xml")
	h.ServeHTTP(rr, req)
	if rr.Code != 400 {
		t.Fatalf("missing encrypt %d", rr.Code)
	}

	// xml parse fail
	rr = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, u, strings.NewReader(`not-xml-or-json`))
	h.ServeHTTP(rr, req)
	if rr.Code != 400 {
		t.Fatalf("xml_parse %d", rr.Code)
	}

	// appid mismatch
	badInner := inner
	badEnc, err := encryptWechat(badInner, "wx1111111111111111", key)
	if err != nil {
		t.Fatal(err)
	}
	postBody := []byte(`<xml><Encrypt><![CDATA[` + badEnc + `]]></Encrypt></xml>`)
	msgSig = sha1Hex(cfg.Token, ts, nonce, badEnc)
	u2 := "/wechat/callback?signature=" + sign + "&timestamp=" + ts + "&nonce=" + nonce + "&msg_signature=" + msgSig + "&encrypt_type=aes"
	rr = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, u2, bytes.NewReader(postBody))
	req.Header.Set("Content-Type", "text/xml")
	h.ServeHTTP(rr, req)
	if rr.Code != 400 {
		t.Fatalf("appid mismatch %d", rr.Code)
	}
}

func TestMsgSignatureMatchesOfficialSort(t *testing.T) {
	token, ts, nonce, enc := "token", "123", "nonce", "ENCRYPTVAL"
	// official: sha1(sort(token, timestamp, nonce, Encrypt))
	got := sha1Hex(token, ts, nonce, enc)
	parts := []string{token, ts, nonce, enc}
	sort.Strings(parts)
	h := sha1.New()
	io.WriteString(h, strings.Join(parts, ""))
	want := hex.EncodeToString(h.Sum(nil))
	if got != want {
		t.Fatalf("sort sha1")
	}
	if !verifyMsgSignature(token, ts, nonce, enc, got) {
		t.Fatal("verify")
	}
}
