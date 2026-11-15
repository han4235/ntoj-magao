package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestThingTextRunesNotBytes(t *testing.T) {
	if thingText("") != "—" || thingText("   ") != "—" {
		t.Fatal("empty")
	}
	wide := strings.Repeat("测", 21)
	got := thingText(wide)
	if utf8.RuneCountInString(got) != 20 {
		t.Fatalf("runes %d", utf8.RuneCountInString(got))
	}
	if len(got) != 60 {
		t.Fatalf("bytes %d", len(got))
	}
	if thingText("测"+strings.Repeat("a", 30)) != "测"+strings.Repeat("a", 19) {
		t.Fatal("mixed")
	}
}

func TestTokenCachedUntilSkew(t *testing.T) {
	secret := "super-secret-value-not-for-logs"
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/cgi-bin/stable_token" {
			http.NotFound(w, r)
			return
		}
		hits++
		var body struct {
			Secret string `json:"secret"`
			Force  bool   `json:"force_refresh"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Secret != secret {
			t.Errorf("secret mismatch")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"access_token":"cached-token","expires_in":7200}`)
	}))
	defer srv.Close()
	api := newWxAPI(srv.URL)
	var logs bytes.Buffer
	log.SetOutput(&logs)
	defer log.SetOutput(os.Stderr)
	first, err := api.accessToken("wx0000000000000000", secret, false)
	if err != nil || first != "cached-token" {
		t.Fatal(err)
	}
	second, err := api.accessToken("wx0000000000000000", secret, false)
	if err != nil || second != first || hits != 1 {
		t.Fatalf("hits=%d err=%v", hits, err)
	}
	api.mu.Lock()
	api.until = time.Now().Add(-time.Second)
	api.mu.Unlock()
	if _, err := api.accessToken("wx0000000000000000", secret, false); err != nil || hits != 2 {
		t.Fatalf("refresh hits=%d err=%v", hits, err)
	}
	if strings.Contains(logs.String(), secret) || strings.Contains(logs.String(), "cached-token") {
		t.Fatal("logged secret or token")
	}
}

func TestTemplateRefreshOnExpiredToken(t *testing.T) {
	secret := "another-secret-value"
	var tokenHits, sendHits int
	var saw []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/cgi-bin/stable_token":
			tokenHits++
			var body struct {
				Force bool `json:"force_refresh"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if tokenHits == 2 && !body.Force {
				t.Errorf("second token fetch should force refresh")
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"access_token":"tok-`+string(rune('0'+tokenHits))+`","expires_in":7200}`)
		case "/cgi-bin/message/template/send":
			sendHits++
			saw = append(saw, r.URL.Query().Get("access_token"))
			if sendHits == 1 {
				_, _ = io.WriteString(w, `{"errcode":40001,"errmsg":"invalid credential"}`)
				return
			}
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	api := newWxAPI(srv.URL)
	code, _, err := api.sendReview("wx0000000000000000", secret, "openid", notifyReq{
		URL:    "https://mahao.anosm.com/homework/1#problem-2",
		Thing4: strings.Repeat("名", 21),
		Thing7: "题",
	})
	if err != nil || code != 0 || tokenHits != 2 || sendHits != 2 {
		t.Fatalf("code=%d hits=%d sends=%d err=%v", code, tokenHits, sendHits, err)
	}
	if len(saw) != 2 || saw[0] == saw[1] || saw[0] == "" {
		t.Fatalf("tokens %#v", saw)
	}
}

func TestNotifyUnboundSkippedAndHMACRejected(t *testing.T) {
	var allowSend bool
	var sawThing4 string
	wx := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !allowSend {
			t.Errorf("wechat called too early %s", r.URL.Path)
			http.Error(w, "no", 500)
			return
		}
		if r.URL.Path == "/cgi-bin/stable_token" {
			_, _ = io.WriteString(w, `{"access_token":"send-token","expires_in":7200}`)
			return
		}
		var msg struct {
			ToUser string                       `json:"touser"`
			Data   map[string]map[string]string `json:"data"`
			URL    string                       `json:"url"`
		}
		_ = json.NewDecoder(r.Body).Decode(&msg)
		if msg.ToUser != "openid-7" {
			t.Errorf("openid %s", msg.ToUser)
		}
		sawThing4 = msg.Data["thing4"]["value"]
		if msg.Data["thing3"]["value"] != "—" {
			t.Errorf("empty class %#v", msg.Data["thing3"])
		}
		if msg.URL != "https://mahao.anosm.com/homework/abc#problem-3" {
			t.Errorf("url %s", msg.URL)
		}
		_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok"}`)
	}))
	defer wx.Close()
	cfg, _, s := testCfg(t)
	s.cfg.AppID = "wx0000000000000000"
	s.cfg.AppSecret = "app-secret-value"
	s.wx = newWxAPI(wx.URL)
	body := []byte(`{"domain":"system","uid":7,"thing4":"小明","thing6":"王老师","thing5":"循环","thing3":"—","thing7":"【通过】求和","url":"https://mahao.anosm.com/homework/abc#problem-3"}`)
	h := s.routes()

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/internal/bind/notify", bytes.NewReader(body))
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned %d", rr.Code)
	}

	rr = postNotify(t, h, cfg.Bridge, body)
	if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), `"skipped":true`) {
		t.Fatalf("unbound %d %s", rr.Code, rr.Body.String())
	}

	if err := s.bind.store.do(func(snap *snapshot) error {
		snap.Bindings = append(snap.Bindings, binding{Domain: "system", UID: 7, OpenID: "openid-7"})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	allowSend = true
	long := `{"domain":"system","uid":7,"thing4":"` + strings.Repeat("测", 21) + `","thing6":"王老师","thing5":"循环","thing3":"","thing7":"求和","url":"https://mahao.anosm.com/homework/abc#problem-3"}`
	rr = postNotify(t, h, cfg.Bridge, []byte(long))
	if rr.Code != http.StatusOK || strings.Contains(rr.Body.String(), `"skipped":true`) {
		t.Fatalf("send %d %s", rr.Code, rr.Body.String())
	}
	if utf8.RuneCountInString(sawThing4) != 20 || len(sawThing4) != 60 {
		t.Fatalf("thing4 %q bytes=%d", sawThing4, len(sawThing4))
	}
}

func postNotify(t *testing.T, h http.Handler, token string, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	ts := time.Now().Unix()
	nonce := strconv.FormatInt(time.Now().UnixNano(), 10)
	sig := signBridge(token, http.MethodPost, "/internal/bind/notify", string(body), ts, nonce)
	req := httptest.NewRequest(http.MethodPost, "/internal/bind/notify", bytes.NewReader(body))
	req.Header.Set("X-Bridge-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-Bridge-Nonce", nonce)
	req.Header.Set("X-Bridge-Signature", sig)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	return rr
}
