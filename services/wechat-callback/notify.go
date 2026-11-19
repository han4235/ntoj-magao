package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	homeworkReviewTemplateID = "kAqk9JX0uupKwvhkfl2ajCumRVztoAiwDyJjb_zsuTI"
	homeworkSubmitTemplateID = "PNWOaPX8eYSX6b068rfRW2TdN0mkmA1EJdJwS38FFpY"
	homeworkAssignTemplateID = "Vtj_3a-KxsOUpF-K3XekPeKMk9PO6sQeJi4L77RBuNY"
	homeworkQATemplateID     = "5NMsu6wgspCb8yHiDiP4WDzKVfDZkAnSoHBf6_Ednhc"
	wechatAPIBase            = "https://api.weixin.qq.com"
	thingLimit               = 20
	tokenSkew                = 5 * time.Minute
)

type notifyReq struct {
	Domain string `json:"domain"`
	UID    int64  `json:"uid"`
	Kind   string `json:"kind"`
	Thing1 string `json:"thing1"`
	Thing2 string `json:"thing2"`
	Thing3 string `json:"thing3"`
	Thing4 string `json:"thing4"`
	Thing5 string `json:"thing5"`
	Thing6 string `json:"thing6"`
	Thing7 string `json:"thing7"`
	Thing8 string `json:"thing8"`
	Thing9  string `json:"thing9"`
	Thing12 string `json:"thing12"`
	Time2   string `json:"time2"`
	Time4   string `json:"time4"`
	Time5  string `json:"time5"`
	URL    string `json:"url"`
}

type wxAPI struct {
	base   string
	client *http.Client

	mu    sync.Mutex
	token string
	until time.Time
}

func newWxAPI(base string) *wxAPI {
	return &wxAPI{
		base:   strings.TrimRight(base, "/"),
		client: &http.Client{Timeout: 8 * time.Second},
	}
}

func thingText(value string) string {
	text := strings.TrimSpace(value)
	if text == "" {
		return "—"
	}
	if utf8.RuneCountInString(text) <= thingLimit {
		return text
	}
	runes := []rune(text)
	return string(runes[:thingLimit])
}

func validJump(raw string) bool {
	if len(raw) == 0 || len(raw) > 1024 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "mahao.anosm.com" {
		return false
	}
	return true
}

func (w *wxAPI) accessToken(appID, secret string, force bool) (string, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !force && w.token != "" && time.Now().Before(w.until) {
		return w.token, nil
	}
	token, expiresIn, err := w.fetchToken(appID, secret, force)
	if err != nil {
		return "", err
	}
	w.token = token
	w.until = tokenUntil(time.Now(), expiresIn)
	return token, nil
}

func tokenUntil(now time.Time, expiresIn int) time.Time {
	life := time.Duration(expiresIn) * time.Second
	if life <= tokenSkew {
		if life <= 0 {
			return now
		}
		return now.Add(life / 2)
	}
	return now.Add(life - tokenSkew)
}

func (w *wxAPI) fetchToken(appID, secret string, force bool) (string, int, error) {
	payload, err := json.Marshal(map[string]any{
		"grant_type":    "client_credential",
		"appid":         appID,
		"secret":        secret,
		"force_refresh": force,
	})
	if err != nil {
		return "", 0, err
	}
	req, err := http.NewRequest(http.MethodPost, w.base+"/cgi-bin/stable_token", bytes.NewReader(payload))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := w.client.Do(req)
	if err != nil {
		log.Printf("wechat_token_fetch error")
		return "", 0, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", 0, err
	}
	if res.StatusCode != http.StatusOK {
		log.Printf("wechat_token_fetch status=%d", res.StatusCode)
		return "", 0, fmt.Errorf("token")
	}
	var body struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		ErrCode     int    `json:"errcode"`
		ErrMsg      string `json:"errmsg"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return "", 0, err
	}
	if body.AccessToken == "" || body.ExpiresIn <= 0 {
		log.Printf("wechat_token_fetch errcode=%d errmsg=%s", body.ErrCode, clip(body.ErrMsg, 120))
		return "", 0, fmt.Errorf("token")
	}
	return body.AccessToken, body.ExpiresIn, nil
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func (w *wxAPI) oauthOpenID(appID, secret, code string) (string, error) {
	endpoint := w.base + "/sns/oauth2/access_token?appid=" + url.QueryEscape(appID) +
		"&secret=" + url.QueryEscape(secret) + "&code=" + url.QueryEscape(code) + "&grant_type=authorization_code"
	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	res, err := w.client.Do(req)
	if err != nil {
		log.Printf("wechat_oauth error")
		return "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var out struct {
		OpenID  string `json:"openid"`
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		log.Printf("wechat_oauth status=%d", res.StatusCode)
		return "", err
	}
	if out.OpenID == "" {
		log.Printf("wechat_oauth errcode=%d errmsg=%s", out.ErrCode, clip(out.ErrMsg, 120))
		return "", fmt.Errorf("oauth")
	}
	return out.OpenID, nil
}

func (w *wxAPI) postTemplate(token string, msg map[string]any) (int, string, error) {
	raw, err := json.Marshal(msg)
	if err != nil {
		return 0, "", err
	}
	endpoint := w.base + "/cgi-bin/message/template/send?access_token=" + url.QueryEscape(token)
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return 0, "", err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := w.client.Do(req)
	if err != nil {
		log.Printf("wechat_template_send error")
		return 0, "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return 0, "", err
	}
	var out struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		log.Printf("wechat_template_send status=%d", res.StatusCode)
		return 0, "", err
	}
	return out.ErrCode, out.ErrMsg, nil
}

const wechatTimeLayout = "2006年01月02日 15:04"

func wechatTimeOK(value string) bool {
	if len(value) != len(wechatTimeLayout) {
		return false
	}
	_, err := time.Parse(wechatTimeLayout, value)
	return err == nil
}

func wechatNow() string {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	return time.Now().In(loc).Format(wechatTimeLayout)
}

func (w *wxAPI) sendAssigned(appID, secret, openID string, req notifyReq) (int, string, error) {
	when := strings.TrimSpace(req.Time5)
	if !wechatTimeOK(when) {
		return 0, "", fmt.Errorf("time")
	}
	msg := map[string]any{
		"touser":      openID,
		"template_id": homeworkAssignTemplateID,
		"url":         req.URL,
		"data": map[string]any{
			"thing2": map[string]string{"value": thingText(req.Thing2)},
			"thing3": map[string]string{"value": thingText(req.Thing3)},
			"thing4": map[string]string{"value": thingText(req.Thing4)},
			"time5":  map[string]string{"value": when},
			"thing8": map[string]string{"value": thingText(req.Thing8)},
		},
	}
	return w.sendTemplate(appID, secret, msg)
}

func (w *wxAPI) sendQA(appID, secret, openID string, req notifyReq) (int, string, error) {
	when := strings.TrimSpace(req.Time2)
	if !wechatTimeOK(when) {
		log.Printf("wechat_qa_time_reject bytes=%d", len(req.Time2))
		when = wechatNow()
	}
	msg := map[string]any{
		"touser":      openID,
		"template_id": homeworkQATemplateID,
		"url":         req.URL,
		"data": map[string]any{
			"thing1":  map[string]string{"value": thingText(req.Thing1)},
			"time2":   map[string]string{"value": when},
			"thing5":  map[string]string{"value": thingText(req.Thing5)},
			"thing6":  map[string]string{"value": thingText(req.Thing6)},
			"thing12": map[string]string{"value": thingText(req.Thing12)},
		},
	}
	return w.sendTemplate(appID, secret, msg)
}

func (w *wxAPI) sendSubmit(appID, secret, openID string, req notifyReq) (int, string, error) {
	when := strings.TrimSpace(req.Time4)
	if !wechatTimeOK(when) {
		return 0, "", fmt.Errorf("time")
	}
	msg := map[string]any{
		"touser":      openID,
		"template_id": homeworkSubmitTemplateID,
		"url":         req.URL,
		"data": map[string]any{
			"thing5": map[string]string{"value": thingText(req.Thing5)},
			"thing2": map[string]string{"value": thingText(req.Thing2)},
			"thing1": map[string]string{"value": thingText(req.Thing1)},
			"thing9": map[string]string{"value": thingText(req.Thing9)},
			"time4":  map[string]string{"value": when},
		},
	}
	return w.sendTemplate(appID, secret, msg)
}

func (w *wxAPI) sendReview(appID, secret, openID string, req notifyReq) (int, string, error) {
	msg := map[string]any{
		"touser":      openID,
		"template_id": homeworkReviewTemplateID,
		"url":         req.URL,
		"data": map[string]any{
			"thing4": map[string]string{"value": thingText(req.Thing4)},
			"thing6": map[string]string{"value": thingText(req.Thing6)},
			"thing5": map[string]string{"value": thingText(req.Thing5)},
			"thing3": map[string]string{"value": thingText(req.Thing3)},
			"thing7": map[string]string{"value": thingText(req.Thing7)},
		},
	}
	return w.sendTemplate(appID, secret, msg)
}

func (w *wxAPI) createBindQR(appID, secret, scene string) (string, error) {
	if !codeRe.MatchString(scene) {
		return "", fmt.Errorf("scene")
	}
	payload, err := json.Marshal(map[string]any{
		"expire_seconds": 600,
		"action_name":    "QR_STR_SCENE",
		"action_info": map[string]any{
			"scene": map[string]string{"scene_str": scene},
		},
	})
	if err != nil {
		return "", err
	}
	post := func(token string) (string, int, error) {
		endpoint := w.base + "/cgi-bin/qrcode/create?access_token=" + url.QueryEscape(token)
		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
		if err != nil {
			return "", 0, err
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := w.client.Do(req)
		if err != nil {
			log.Printf("wechat_qrcode_create error")
			return "", 0, err
		}
		defer res.Body.Close()
		raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		if err != nil {
			return "", 0, err
		}
		var body struct {
			Ticket  string `json:"ticket"`
			ErrCode int    `json:"errcode"`
			ErrMsg  string `json:"errmsg"`
		}
		if err := json.Unmarshal(raw, &body); err != nil {
			return "", 0, err
		}
		if body.Ticket == "" {
			log.Printf("wechat_qrcode_create errcode=%d errmsg=%s", body.ErrCode, clip(body.ErrMsg, 120))
			return "", body.ErrCode, fmt.Errorf("qr")
		}
		return "https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=" + url.QueryEscape(body.Ticket), 0, nil
	}
	token, err := w.accessToken(appID, secret, false)
	if err != nil {
		return "", err
	}
	qr, code, err := post(token)
	if err != nil && (code == 40001 || code == 42001) {
		token, err = w.accessToken(appID, secret, true)
		if err != nil {
			return "", err
		}
		qr, _, err = post(token)
	}
	return qr, err
}

func (b *bindAPI) qr(req bindReq, appID, secret string, wx *wxAPI) (bindResp, int, error) {
	if strings.TrimSpace(appID) == "" || strings.TrimSpace(secret) == "" || wx == nil {
		return bindResp{Status: "unconfigured"}, http.StatusServiceUnavailable, errUnconfigured
	}
	resp, code, err := b.mint(req)
	if err != nil || resp.Status != "waiting" {
		resp.Code = ""
		return resp, code, err
	}
	scene := resp.Code
	resp.Code = ""
	qr, err := wx.createBindQR(appID, secret, scene)
	if err != nil {
		return bindResp{}, 0, err
	}
	resp.QR = qr
	return resp, http.StatusOK, nil
}

func (w *wxAPI) sendTemplate(appID, secret string, msg map[string]any) (int, string, error) {
	token, err := w.accessToken(appID, secret, false)
	if err != nil {
		return 0, "", err
	}
	code, errmsg, err := w.postTemplate(token, msg)
	if err != nil {
		return 0, "", err
	}
	if code == 40001 || code == 42001 {
		token, err = w.accessToken(appID, secret, true)
		if err != nil {
			return code, errmsg, err
		}
		code, errmsg, err = w.postTemplate(token, msg)
	}
	return code, errmsg, err
}

func parseNotify(body []byte) (notifyReq, error) {
	var req notifyReq
	if err := json.Unmarshal(body, &req); err != nil {
		return req, errBadJSON
	}
	req.Domain = strings.TrimSpace(req.Domain)
	if !domainRe.MatchString(req.Domain) || req.UID <= 0 || req.UID >= 1e15 {
		return req, errBadJSON
	}
	if !validJump(strings.TrimSpace(req.URL)) {
		return req, errBadJSON
	}
	req.URL = strings.TrimSpace(req.URL)
	return req, nil
}

func (s *server) handleTemplateNotify(w http.ResponseWriter, r *http.Request, body []byte) {
	if strings.TrimSpace(s.cfg.AppID) == "" || strings.TrimSpace(s.cfg.AppSecret) == "" {
		s.reply(w, r, http.StatusServiceUnavailable, "unconfigured", "application/json; charset=utf-8", []byte(`{"status":"unconfigured"}`))
		return
	}
	req, err := parseNotify(body)
	if err != nil {
		s.reply(w, r, http.StatusBadRequest, "bad_request", "application/json; charset=utf-8", []byte(`{"status":"bad_request"}`))
		return
	}
	openid := ""
	if s.bind != nil && s.bind.store != nil {
		openid = s.bind.store.openID(req.Domain, req.UID)
	}
	if openid == "" {
		s.reply(w, r, http.StatusOK, "skipped", "application/json; charset=utf-8", []byte(`{"skipped":true}`))
		return
	}
	if s.wx == nil {
		s.reply(w, r, http.StatusBadGateway, "bridge", "application/json; charset=utf-8", []byte(`{"status":"bridge"}`))
		return
	}
	var code int
	var errmsg string
	if req.Kind == "submit" {
		code, errmsg, err = s.wx.sendSubmit(s.cfg.AppID, s.cfg.AppSecret, openid, req)
	} else if req.Kind == "qa" {
		code, errmsg, err = s.wx.sendQA(s.cfg.AppID, s.cfg.AppSecret, openid, req)
	} else if req.Kind == "assigned" {
		code, errmsg, err = s.wx.sendAssigned(s.cfg.AppID, s.cfg.AppSecret, openid, req)
	} else {
		code, errmsg, err = s.wx.sendReview(s.cfg.AppID, s.cfg.AppSecret, openid, req)
	}
	if err != nil {
		log.Printf("wechat_template_send_error kind=%s err=%s", req.Kind, err.Error())
		s.reply(w, r, http.StatusBadGateway, "bridge", "application/json; charset=utf-8", []byte(`{"status":"bridge"}`))
		return
	}
	if code != 0 {
		log.Printf("wechat_template errcode=%d errmsg=%s", code, clip(errmsg, 120))
		raw, _ := json.Marshal(map[string]any{"errcode": code, "errmsg": clip(errmsg, 120)})
		s.reply(w, r, http.StatusBadGateway, "wechat", "application/json; charset=utf-8", raw)
		return
	}
	log.Printf("wechat_template errcode=0")
	s.reply(w, r, http.StatusOK, "ok", "application/json; charset=utf-8", []byte(`{"skipped":false}`))
}
