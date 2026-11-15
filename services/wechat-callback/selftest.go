package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func runSelfTest(cfg config) error {
	base := "http://" + cfg.ListenAddr
	client := &http.Client{Timeout: 5 * time.Second}

	// health
	res, body, err := do(client, http.MethodGet, base+"/health", nil, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != 200 || !strings.Contains(string(body), `"configured":true`) {
		return fmt.Errorf("health status=%d", res.StatusCode)
	}

	// callback missing params
	res, _, err = do(client, http.MethodGet, base+"/wechat/callback", nil, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != 400 {
		return fmt.Errorf("callback empty want 400 got %d", res.StatusCode)
	}

	// bad signature
	res, _, err = do(client, http.MethodGet, base+"/wechat/callback?signature=deadbeef&timestamp=1&nonce=2&echostr=abc", nil, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != 401 {
		return fmt.Errorf("callback bad sig want 401 got %d", res.StatusCode)
	}

	// good GET echostr
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	nonce := "nonce" + ts
	echo := "echo-" + ts
	sig := sha1Hex(cfg.Token, ts, nonce)
	res, body, err = do(client, http.MethodGet, base+"/wechat/callback?signature="+sig+"&timestamp="+ts+"&nonce="+nonce+"&echostr="+echo, nil, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != 200 || string(body) != echo {
		return fmt.Errorf("echostr status=%d", res.StatusCode)
	}

	// AES POST of a non-code text, expect success
	key, err := aesKeyFromEncoding(cfg.AESKey)
	if err != nil {
		return fmt.Errorf("aes key")
	}
	inner := `<xml><ToUserName><![CDATA[gh]]></ToUserName><FromUserName><![CDATA[openid-selftest]]></FromUserName><CreateTime>1</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[hello]]></Content></xml>`
	enc, err := encryptWechat(inner, cfg.AppID, key)
	if err != nil {
		return err
	}
	postBody := []byte(`<xml><Encrypt><![CDATA[` + enc + `]]></Encrypt></xml>`)
	ts = strconv.FormatInt(time.Now().Unix(), 10)
	nonce = "n2" + ts
	msgSig := sha1Hex(cfg.Token, ts, nonce, enc)
	sign := sha1Hex(cfg.Token, ts, nonce)
	u := base + "/wechat/callback?signature=" + sign + "&timestamp=" + ts + "&nonce=" + nonce + "&msg_signature=" + msgSig + "&encrypt_type=aes"
	res, body, err = do(client, http.MethodPost, u, postBody, map[string]string{"Content-Type": "application/xml"})
	if err != nil {
		return err
	}
	if res.StatusCode != 200 || string(body) != "success" {
		return fmt.Errorf("aes post status=%d", res.StatusCode)
	}

	// bad msg signature
	res, _, err = do(client, http.MethodPost, base+"/wechat/callback?signature="+sign+"&timestamp="+ts+"&nonce="+nonce+"&msg_signature=00&encrypt_type=aes", postBody, map[string]string{"Content-Type": "application/xml"})
	if err != nil {
		return err
	}
	if res.StatusCode != 401 {
		return fmt.Errorf("bad msg sig want 401 got %d", res.StatusCode)
	}

	// internal bind unauth
	res, _, err = do(client, http.MethodPost, base+"/internal/bind/status", []byte(`{"domain":"system","uid":1}`), map[string]string{"Content-Type": "application/json"})
	if err != nil {
		return err
	}
	if res.StatusCode != 401 {
		return fmt.Errorf("bind unauth want 401 got %d", res.StatusCode)
	}

	if len(cfg.Bridge) < 32 {
		return fmt.Errorf("bridge token missing")
	}

	// full bind flow
	uid := time.Now().Unix()%100000000 + 1000
	mint, status, err := bindCall(client, cfg, base, "mint", "system", uid)
	if err != nil {
		return err
	}
	if status != 200 || mint.Status != "waiting" || !codeRe.MatchString(mint.Code) {
		return fmt.Errorf("mint status=%d state=%s", status, mint.Status)
	}
	st, status, err := bindCall(client, cfg, base, "status", "system", uid)
	if err != nil {
		return err
	}
	if status != 200 || st.Status != "waiting" || st.Code != "" {
		return fmt.Errorf("status waiting")
	}

	// send the code as an encrypted WeChat text
	inner = `<xml><ToUserName><![CDATA[gh]]></ToUserName><FromUserName><![CDATA[openid-selftest-` + strconv.FormatInt(uid, 10) + `]]></FromUserName><CreateTime>1</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[` + mint.Code + `]]></Content></xml>`
	enc, err = encryptWechat(inner, cfg.AppID, key)
	if err != nil {
		return err
	}
	postBody = []byte(`<xml><Encrypt><![CDATA[` + enc + `]]></Encrypt></xml>`)
	ts = strconv.FormatInt(time.Now().Unix(), 10)
	nonce = "n3" + ts
	msgSig = sha1Hex(cfg.Token, ts, nonce, enc)
	sign = sha1Hex(cfg.Token, ts, nonce)
	u = base + "/wechat/callback?signature=" + sign + "&timestamp=" + ts + "&nonce=" + nonce + "&msg_signature=" + msgSig + "&encrypt_type=aes"
	res, body, err = do(client, http.MethodPost, u, postBody, map[string]string{"Content-Type": "application/xml"})
	if err != nil {
		return err
	}
	if res.StatusCode != 200 || string(body) != "success" {
		return fmt.Errorf("code post status=%d", res.StatusCode)
	}

	st, status, err = bindCall(client, cfg, base, "status", "system", uid)
	if err != nil {
		return err
	}
	if status != 200 || st.Status != "pending" {
		return fmt.Errorf("want pending got %s http=%d", st.Status, status)
	}
	st, status, err = bindCall(client, cfg, base, "confirm", "system", uid)
	if err != nil {
		return err
	}
	if status != 200 || st.Status != "bound" {
		return fmt.Errorf("want bound got %s http=%d", st.Status, status)
	}
	st, status, err = bindCall(client, cfg, base, "unbind", "system", uid)
	if err != nil {
		return err
	}
	if status != 200 || st.Status != "unbound" {
		return fmt.Errorf("want unbound after unbind got %s", st.Status)
	}

	// unknown path
	res, _, err = do(client, http.MethodGet, base+"/no-such", nil, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != 404 {
		return fmt.Errorf("unknown want 404 got %d", res.StatusCode)
	}
	return nil
}

func bindCall(client *http.Client, cfg config, base, op, domain string, uid int64) (bindResp, int, error) {
	body := []byte(`{"domain":"` + domain + `","uid":` + strconv.FormatInt(uid, 10) + `}`)
	ts := time.Now().Unix()
	nonce := randomNonce()
	path := "/internal/bind/" + op
	sig := signBridge(cfg.Bridge, "POST", path, string(body), ts, nonce)
	res, raw, err := do(client, http.MethodPost, base+path, body, map[string]string{
		"Content-Type":       "application/json",
		"Accept":             "application/json",
		"X-Bridge-Timestamp": strconv.FormatInt(ts, 10),
		"X-Bridge-Nonce":     nonce,
		"X-Bridge-Signature": sig,
	})
	if err != nil {
		return bindResp{}, 0, err
	}
	var resp bindResp
	_ = json.Unmarshal(raw, &resp)
	return resp, res.StatusCode, nil
}

func randomNonce() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%x", b)
}

func do(client *http.Client, method, url string, body []byte, headers map[string]string) (*http.Response, []byte, error) {
	var rdr io.Reader
	if body != nil {
		rdr = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, url, rdr)
	if err != nil {
		return nil, nil, err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	return res, raw, err
}
