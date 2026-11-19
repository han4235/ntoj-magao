package main

import (
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

type config struct {
	Token            string
	AESKey           string
	AppID            string
	ListenAddr       string
	MaxBody          int64
	Bridge           string
	StorePath        string
	DebugCapture     bool
	DebugCapturePath string
	AppSecret        string
}

func loadEnvFile(path string) {
	b, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || !strings.Contains(line, "=") {
			continue
		}
		i := strings.Index(line, "=")
		k := strings.TrimSpace(line[:i])
		v := strings.TrimSpace(line[i+1:])
		if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
			v = v[1 : len(v)-1]
		}
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}

func loadConfig() config {
	if p := strings.TrimSpace(os.Getenv("WECHAT_CALLBACK_ENV")); p != "" {
		loadEnvFile(p)
	} else {
		loadEnvFile("/etc/wechat-callback/wechat-callback.env")
	}
	max := int64(65536)
	if v := strings.TrimSpace(os.Getenv("MAX_BODY_BYTES")); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			max = n
		}
	}
	listen := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if listen == "" {
		listen = "127.0.0.1:19080"
	}
	store := strings.TrimSpace(os.Getenv("WECHAT_BIND_STORE"))
	if store == "" {
		store = "/var/lib/wechat-callback/bind.json"
	}
	debug := strings.TrimSpace(os.Getenv("WECHAT_DEBUG_CAPTURE")) == "1"
	return config{
		Token:            strings.TrimSpace(os.Getenv("WECHAT_TOKEN")),
		AESKey:           strings.TrimSpace(os.Getenv("WECHAT_ENCODING_AES_KEY")),
		AppID:            strings.TrimSpace(os.Getenv("WECHAT_APP_ID")),
		ListenAddr:       listen,
		MaxBody:          max,
		Bridge:           strings.TrimSpace(os.Getenv("WECHAT_BIND_BRIDGE_TOKEN")),
		StorePath:        store,
		DebugCapture:     debug,
		DebugCapturePath: "/var/lib/wechat-callback/debug-last-fail.txt",
		AppSecret:        strings.TrimSpace(os.Getenv("WECHAT_APP_SECRET")),
	}
}

func (c config) wechatConfigured() bool {
	return c.Token != "" && len(c.AESKey) == 43 && c.AppID != ""
}

type server struct {
	cfg  config
	bind *bindAPI
	key  []byte
	wx   *wxAPI
}

func newServer(cfg config, st *store) (*server, error) {
	s := &server{cfg: cfg, bind: newBindAPI(st, cfg.Bridge), wx: newWxAPI(wechatAPIBase)}
	if cfg.AESKey != "" {
		key, err := aesKeyFromEncoding(cfg.AESKey)
		if err != nil {
			return nil, err
		}
		s.key = key
	}
	return s, nil
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.handleHealth)
	mux.HandleFunc("/wechat/callback", s.handleCallback)
	mux.HandleFunc("/internal/bind/", s.handleBind)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" && r.URL.Path != "/wechat/callback" && !strings.HasPrefix(r.URL.Path, "/internal/bind/") {
			s.reply(w, r, http.StatusNotFound, "not_found", "text/plain; charset=utf-8", nil)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "text/plain; charset=utf-8", nil)
		return
	}
	if !s.cfg.wechatConfigured() {
		body, _ := json.Marshal(map[string]bool{"configured": false})
		s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "application/json; charset=utf-8", append(body, '\n'))
		return
	}
	body, _ := json.Marshal(map[string]bool{"configured": true})
	s.reply(w, r, http.StatusOK, "ok", "application/json; charset=utf-8", append(body, '\n'))
}

func (s *server) handleCallback(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.wechatConfigured() {
		s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "text/plain; charset=utf-8", nil)
		return
	}
	q := r.URL.Query()
	signature := q.Get("signature")
	timestamp := q.Get("timestamp")
	nonce := q.Get("nonce")
	msgSig := q.Get("msg_signature")
	echostr := q.Get("echostr")

	switch r.Method {
	case http.MethodGet:
		if timestamp == "" || nonce == "" || signature == "" || echostr == "" {
			s.reply(w, r, http.StatusBadRequest, "bad_request", "text/plain; charset=utf-8", nil)
			return
		}
		if !verifySignature(s.cfg.Token, timestamp, nonce, signature) {
			s.reply(w, r, http.StatusUnauthorized, "bad_signature", "text/plain; charset=utf-8", nil)
			return
		}
		s.reply(w, r, http.StatusOK, "ok", "text/plain; charset=utf-8", []byte(echostr))
		return
	case http.MethodPost:
		body, err := io.ReadAll(io.LimitReader(r.Body, s.cfg.MaxBody+1))
		if err != nil {
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", "body_read", nil)
			return
		}
		if int64(len(body)) > s.cfg.MaxBody {
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", "body_too_large", body)
			return
		}
		msg, err := parseEnvelope(body)
		if err != nil {
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", "xml_parse", body)
			return
		}
		if strings.TrimSpace(msg.Encrypt) == "" {
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", "missing_encrypt", body)
			return
		}
		if !verifyMsgSignature(s.cfg.Token, timestamp, nonce, msg.Encrypt, msgSig) {
			s.callbackFail(w, r, http.StatusUnauthorized, "bad_msg_signature", "bad_msg_signature", body)
			return
		}
		plain, err := decryptWechat(msg.Encrypt, s.cfg.AppID, s.key)
		if err != nil {
			reason := "decrypt"
			if err == errAppID {
				reason = "appid_mismatch"
			}
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", reason, body)
			return
		}
		inner, err := parseEnvelope([]byte(plain))
		if err != nil {
			s.callbackFail(w, r, http.StatusBadRequest, "bad_request", "inner_xml", body)
			return
		}
		msg = inner
		if strings.EqualFold(msg.MsgType, "text") && codeRe.MatchString(strings.TrimSpace(msg.Content)) {
			s.bind.receiveCode(msg.FromUserName, msg.Content)
		}
		if strings.EqualFold(msg.MsgType, "event") {
			ev := strings.ToLower(strings.TrimSpace(msg.Event))
			if ev == "scan" || ev == "subscribe" {
				s.bind.receiveScene(msg.FromUserName, msg.EventKey)
			}
		}
		s.reply(w, r, http.StatusOK, "ok", "text/plain; charset=utf-8", []byte("success"))
		return
	default:
		s.reply(w, r, http.StatusBadRequest, "bad_request", "text/plain; charset=utf-8", nil)
	}
}

func (s *server) handleBind(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		s.reply(w, r, http.StatusNotFound, "not_found", "text/plain; charset=utf-8", nil)
		return
	}
	op := strings.TrimPrefix(r.URL.Path, "/internal/bind/")
	op = strings.Trim(op, "/")
	switch op {
	case "mint", "qr", "status", "confirm", "cancel", "unbind", "notify", "oauth", "bound":
	default:
		s.reply(w, r, http.StatusNotFound, "not_found", "text/plain; charset=utf-8", nil)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, s.cfg.MaxBody+1))
	if err != nil || int64(len(body)) > s.cfg.MaxBody {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
		return
	}
	if err := s.bind.authorize(r, body); err != nil {
		switch err {
		case errUnconfigured:
			s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "application/json; charset=utf-8", []byte(`{"status":"unconfigured"}`))
		case errAuth:
			s.reply(w, r, http.StatusUnauthorized, "auth", "application/json; charset=utf-8", []byte(`{"status":"auth"}`))
		default:
			s.reply(w, r, http.StatusUnauthorized, "auth", "application/json; charset=utf-8", []byte(`{"status":"auth"}`))
		}
		return
	}
	if op == "notify" {
		s.handleTemplateNotify(w, r, body)
		return
	}
	if op == "oauth" {
		s.handleOAuth(w, r, body)
		return
	}
	if op == "bound" {
		s.handleBound(w, r, body)
		return
	}
	req, err := parseBindReq(body)
	if err != nil {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
		return
	}
	var resp bindResp
	var code int
	if op == "qr" {
		resp, code, err = s.bind.qr(req, s.cfg.AppID, s.cfg.AppSecret, s.wx)
	} else {
		resp, code, err = s.bind.handle(op, req)
	}
	if err == errRate {
		s.reply(w, r, http.StatusTooManyRequests, "rate", "application/json; charset=utf-8", []byte(`{"status":"rate"}`))
		return
	}
	if err != nil && code == 0 {
		s.reply(w, r, http.StatusInternalServerError, "bridge", "application/json; charset=utf-8", []byte(`{"status":"bridge"}`))
		return
	}
	raw, _ := json.Marshal(resp)
	result := resp.Status
	if result == "" {
		result = "ok"
	}
	s.reply(w, r, code, result, "application/json; charset=utf-8", raw)
}

func (s *server) handleOAuth(w http.ResponseWriter, r *http.Request, body []byte) {
	if strings.TrimSpace(s.cfg.AppID) == "" || strings.TrimSpace(s.cfg.AppSecret) == "" || s.wx == nil || s.bind == nil || s.bind.store == nil {
		s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "application/json; charset=utf-8", []byte(`{"status":"unconfigured"}`))
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if len(bytesTrim(body)) > 0 {
		if err := json.Unmarshal(body, &req); err != nil {
			s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
			return
		}
	}
	code := strings.TrimSpace(req.Code)
	if code == "" {
		raw, _ := json.Marshal(map[string]string{"status": "appid", "appid": s.cfg.AppID})
		s.reply(w, r, http.StatusOK, "appid", "application/json; charset=utf-8", raw)
		return
	}
	if len(code) > 256 || strings.ContainsAny(code, " \r\n") {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
		return
	}
	openid, err := s.wx.oauthOpenID(s.cfg.AppID, s.cfg.AppSecret, code)
	if err != nil {
		s.reply(w, r, http.StatusBadGateway, "oauth", "application/json; charset=utf-8", []byte(`{"status":"oauth"}`))
		return
	}
	domain, uid, ok := s.bind.store.bindingByOpenID(openid)
	if !ok {
		s.reply(w, r, http.StatusOK, "unbound", "application/json; charset=utf-8", []byte(`{"status":"unbound"}`))
		return
	}
	raw, _ := json.Marshal(map[string]any{"status": "bound", "domain": domain, "uid": uid})
	s.reply(w, r, http.StatusOK, "bound", "application/json; charset=utf-8", raw)
}

func (s *server) handleBound(w http.ResponseWriter, r *http.Request, body []byte) {
	if s.bind == nil || s.bind.store == nil {
		s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "application/json; charset=utf-8", []byte(`{"status":"unconfigured"}`))
		return
	}
	var req struct {
		Domain string  `json:"domain"`
		UIDs   []int64 `json:"uids"`
	}
	if err := json.Unmarshal(body, &req); err != nil || !domainRe.MatchString(req.Domain) || len(req.UIDs) > 500 {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
		return
	}
	raw, _ := json.Marshal(map[string]any{"status": "ok", "uids": s.bind.store.boundUIDs(req.Domain, req.UIDs)})
	s.reply(w, r, http.StatusOK, "ok", "application/json; charset=utf-8", raw)
}

func bytesTrim(b []byte) []byte {
	return []byte(strings.TrimSpace(string(b)))
}

func (s *server) reply(w http.ResponseWriter, r *http.Request, status int, result, ctype string, body []byte) {
	if ctype != "" {
		w.Header().Set("Content-Type", ctype)
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if body != nil {
		_, _ = w.Write(body)
	}
	log.Printf("method=%s path=%s status=%d result=%s", r.Method, r.URL.Path, status, result)
}

func queryParamNames(r *http.Request) string {
	q := r.URL.Query()
	names := make([]string, 0, len(q))
	for k := range q {
		names = append(names, k)
	}
	sort.Strings(names)
	return strings.Join(names, ",")
}

func (s *server) callbackFail(w http.ResponseWriter, r *http.Request, status int, result, reason string, reqBody []byte) {
	ctype := r.Header.Get("Content-Type")
	log.Printf("method=%s path=%s status=%d result=%s reason=%s query_params=%s body_len=%d content_type=%s",
		r.Method, r.URL.Path, status, result, reason, queryParamNames(r), len(reqBody), ctype)
	if r.Method == http.MethodPost && s.cfg.DebugCapture {
		s.writeDebugCapture(r, reqBody)
	}
	if ctype == "" {
		ctype = "text/plain; charset=utf-8"
	}
	// Reuse reply's headers/body, but skip its generic log line by writing here.
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
}

func (s *server) writeDebugCapture(r *http.Request, reqBody []byte) {
	path := s.cfg.DebugCapturePath
	if path == "" {
		path = "/var/lib/wechat-callback/debug-last-fail.txt"
	}
	var b strings.Builder
	b.WriteString("query=")
	b.WriteString(r.URL.RawQuery)
	b.WriteString("\ncontent-type=")
	b.WriteString(r.Header.Get("Content-Type"))
	b.WriteString("\nbody-len=")
	b.WriteString(strconv.Itoa(len(reqBody)))
	b.WriteString("\n--- body ---\n")
	b.Write(reqBody)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(b.String()), 0600); err != nil {
		log.Printf("debug_capture_write_error")
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		log.Printf("debug_capture_write_error")
		return
	}
	_ = os.Chmod(path, 0600)
}

func serve(cfg config) error {
	st, err := openStore(cfg.StorePath)
	if err != nil {
		return err
	}
	s, err := newServer(cfg, st)
	if err != nil {
		return err
	}
	log.Printf("listen=%s configured=%t debug_capture=%t", cfg.ListenAddr, cfg.wechatConfigured(), cfg.DebugCapture)
	hs := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           s.routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       30 * time.Second,
		BaseContext:       nil,
	}
	ln, err := net.Listen("tcp", cfg.ListenAddr)
	if err != nil {
		return err
	}
	return hs.Serve(ln)
}
