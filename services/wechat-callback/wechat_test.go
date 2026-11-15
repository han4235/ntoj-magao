package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
