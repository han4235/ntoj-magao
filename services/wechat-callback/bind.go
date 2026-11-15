package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	codeDigits     = 12
	codeTTL        = 15 * time.Minute
	bridgeSkew     = 5 * time.Minute
	maxTicketsUser = 1
)

var domainRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
var codeRe = regexp.MustCompile(`^[0-9]{12}$`)

type bindReq struct {
	Domain string `json:"domain"`
	UID    int64  `json:"uid"`
}

type bindResp struct {
	Status string `json:"status"`
	Code   string `json:"code,omitempty"`
	QR     string `json:"qr,omitempty"`
}

type bindAPI struct {
	store *store
	token string
	now   func() time.Time

	nonceMu sync.Mutex
	nonces  map[string]int64

	rateMu sync.Mutex
	rates  map[string][]int64
}

func newBindAPI(st *store, token string) *bindAPI {
	return &bindAPI{
		store:  st,
		token:  token,
		now:    time.Now,
		nonces: map[string]int64{},
		rates:  map[string][]int64{},
	}
}

func signBridge(token, method, path, body string, timestamp int64, nonce string) string {
	sum := sha256.Sum256([]byte(body))
	msg := strings.Join([]string{
		strings.ToUpper(method),
		path,
		strconv.FormatInt(timestamp, 10),
		nonce,
		hex.EncodeToString(sum[:]),
	}, "\n")
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte(msg))
	return hex.EncodeToString(mac.Sum(nil))
}

func (b *bindAPI) authorize(r *http.Request, body []byte) error {
	if len(b.token) < 32 {
		return errUnconfigured
	}
	tsStr := r.Header.Get("X-Bridge-Timestamp")
	nonce := r.Header.Get("X-Bridge-Nonce")
	sig := r.Header.Get("X-Bridge-Signature")
	if tsStr == "" || nonce == "" || sig == "" || len(nonce) < 8 {
		return errAuth
	}
	ts, err := strconv.ParseInt(tsStr, 10, 64)
	if err != nil {
		return errAuth
	}
	now := b.now().Unix()
	if ts < now-int64(bridgeSkew.Seconds()) || ts > now+int64(bridgeSkew.Seconds()) {
		return errAuth
	}
	want := signBridge(b.token, r.Method, r.URL.Path, string(body), ts, nonce)
	if subtle.ConstantTimeCompare([]byte(strings.ToLower(sig)), []byte(want)) != 1 {
		return errAuth
	}
	b.nonceMu.Lock()
	defer b.nonceMu.Unlock()
	// drop old
	for k, exp := range b.nonces {
		if exp < now {
			delete(b.nonces, k)
		}
	}
	key := tsStr + ":" + nonce
	if _, ok := b.nonces[key]; ok {
		return errAuth
	}
	b.nonces[key] = now + int64(bridgeSkew.Seconds())
	return nil
}

func (b *bindAPI) rateOK(key string, limit int, window time.Duration) bool {
	now := b.now().UnixNano()
	cut := now - window.Nanoseconds()
	b.rateMu.Lock()
	defer b.rateMu.Unlock()
	xs := b.rates[key]
	out := xs[:0]
	for _, t := range xs {
		if t >= cut {
			out = append(out, t)
		}
	}
	if len(out) >= limit {
		b.rates[key] = out
		return false
	}
	b.rates[key] = append(out, now)
	return true
}

var (
	errAuth         = errors.New("auth")
	errUnconfigured = errors.New("unconfigured")
	errRate         = errors.New("rate")
	errBadJSON      = errors.New("bad_request")
)

func parseBindReq(body []byte) (bindReq, error) {
	var req bindReq
	dec := json.NewDecoder(strings.NewReader(string(body)))
	dec.DisallowUnknownFields()
	if err := json.Unmarshal(body, &req); err != nil {
		return req, errBadJSON
	}
	if !domainRe.MatchString(req.Domain) {
		return req, errBadJSON
	}
	if req.UID <= 0 || req.UID >= 1e15 {
		return req, errBadJSON
	}
	return req, nil
}

func (b *bindAPI) handle(op string, req bindReq) (bindResp, int, error) {
	switch op {
	case "mint":
		return b.mint(req)
	case "status":
		return b.status(req)
	case "confirm":
		return b.confirm(req)
	case "cancel":
		return b.cancel(req)
	case "unbind":
		return b.unbind(req)
	default:
		return bindResp{}, http.StatusNotFound, errors.New("not_found")
	}
}

func accountKey(domain string, uid int64) string {
	return domain + "\x00" + strconv.FormatInt(uid, 10)
}

func (b *bindAPI) mint(req bindReq) (bindResp, int, error) {
	if !b.rateOK("mint:"+accountKey(req.Domain, req.UID), 10, time.Minute) {
		return bindResp{Status: "rate"}, http.StatusTooManyRequests, errRate
	}
	var resp bindResp
	code := http.StatusOK
	err := b.store.do(func(s *snapshot) error {
		if bnd := findBinding(s, req.Domain, req.UID); bnd != nil {
			resp = bindResp{Status: "bound"}
			return nil
		}
		// invalidate existing tickets for this account
		filtered := s.Tickets[:0]
		for _, t := range s.Tickets {
			if t.Domain == req.Domain && t.UID == req.UID {
				continue
			}
			filtered = append(filtered, t)
		}
		s.Tickets = filtered
		c, err := newCode(s)
		if err != nil {
			return err
		}
		s.Tickets = append(s.Tickets, ticket{
			Code:      c,
			Domain:    req.Domain,
			UID:       req.UID,
			ExpiresAt: b.now().Add(codeTTL).Unix(),
			Status:    "waiting",
		})
		resp = bindResp{Status: "waiting", Code: c}
		return nil
	})
	return resp, code, err
}

func (b *bindAPI) status(req bindReq) (bindResp, int, error) {
	var resp bindResp
	err := b.store.do(func(s *snapshot) error {
		resp = currentStatus(s, req.Domain, req.UID)
		// never leak code on status
		resp.Code = ""
		return nil
	})
	return resp, http.StatusOK, err
}

func (b *bindAPI) confirm(req bindReq) (bindResp, int, error) {
	var resp bindResp
	status := http.StatusOK
	err := b.store.do(func(s *snapshot) error {
		if bnd := findBinding(s, req.Domain, req.UID); bnd != nil {
			resp = bindResp{Status: "bound"}
			return nil
		}
		t := findTicket(s, req.Domain, req.UID)
		if t == nil {
			resp = bindResp{Status: "unbound"}
			return nil
		}
		if t.Status == "conflict" {
			resp = bindResp{Status: "conflict"}
			status = http.StatusConflict
			return nil
		}
		if t.Status != "pending" || t.OpenID == "" {
			resp = currentStatus(s, req.Domain, req.UID)
			resp.Code = ""
			return nil
		}
		if conflictOpenID(s, t.OpenID, req.Domain, req.UID) {
			t.Status = "conflict"
			resp = bindResp{Status: "conflict"}
			status = http.StatusConflict
			return nil
		}
		if findBinding(s, req.Domain, req.UID) != nil {
			resp = bindResp{Status: "conflict"}
			status = http.StatusConflict
			return nil
		}
		s.Bindings = append(s.Bindings, binding{
			Domain:  req.Domain,
			UID:     req.UID,
			OpenID:  t.OpenID,
			BoundAt: b.now().Unix(),
		})
		removeTickets(s, req.Domain, req.UID)
		resp = bindResp{Status: "bound"}
		return nil
	})
	return resp, status, err
}

func (b *bindAPI) cancel(req bindReq) (bindResp, int, error) {
	var resp bindResp
	err := b.store.do(func(s *snapshot) error {
		if bnd := findBinding(s, req.Domain, req.UID); bnd != nil {
			resp = bindResp{Status: "bound"}
			return nil
		}
		removeTickets(s, req.Domain, req.UID)
		resp = bindResp{Status: "unbound"}
		return nil
	})
	return resp, http.StatusOK, err
}

func (b *bindAPI) unbind(req bindReq) (bindResp, int, error) {
	var resp bindResp
	err := b.store.do(func(s *snapshot) error {
		out := s.Bindings[:0]
		for _, bnd := range s.Bindings {
			if bnd.Domain == req.Domain && bnd.UID == req.UID {
				continue
			}
			out = append(out, bnd)
		}
		s.Bindings = out
		removeTickets(s, req.Domain, req.UID)
		resp = bindResp{Status: "unbound"}
		return nil
	})
	return resp, http.StatusOK, err
}

// receiveCode maps a 12-digit text message from openid to a pending ticket.
func (b *bindAPI) receiveCode(openid, content string) {
	code := strings.TrimSpace(content)
	if !codeRe.MatchString(code) || openid == "" {
		return
	}
	_ = b.store.do(func(s *snapshot) error {
		var found *ticket
		for i := range s.Tickets {
			if s.Tickets[i].Code == code {
				found = &s.Tickets[i]
				break
			}
		}
		if found == nil || found.ExpiresAt < b.now().Unix() {
			return nil
		}
		if findBinding(s, found.Domain, found.UID) != nil {
			return nil
		}
		if conflictOpenID(s, openid, found.Domain, found.UID) {
			found.Status = "conflict"
			found.OpenID = openid
			return nil
		}
		found.OpenID = openid
		found.Status = "pending"
		return nil
	})
}

// receiveScene binds immediately when the scene is one of our temporary QR codes.
func (b *bindAPI) receiveScene(openid, eventKey string) {
	code := strings.TrimPrefix(strings.TrimSpace(eventKey), "qrscene_")
	if !codeRe.MatchString(code) || openid == "" {
		return
	}
	b.receiveCode(openid, code)
	_ = b.store.do(func(s *snapshot) error {
		var found *ticket
		for i := range s.Tickets {
			if s.Tickets[i].Code == code {
				found = &s.Tickets[i]
				break
			}
		}
		if found == nil || found.Status != "pending" || found.OpenID == "" || found.ExpiresAt < b.now().Unix() {
			return nil
		}
		if findBinding(s, found.Domain, found.UID) != nil || conflictOpenID(s, found.OpenID, found.Domain, found.UID) {
			found.Status = "conflict"
			return nil
		}
		s.Bindings = append(s.Bindings, binding{
			Domain:  found.Domain,
			UID:     found.UID,
			OpenID:  found.OpenID,
			BoundAt: b.now().Unix(),
		})
		removeTickets(s, found.Domain, found.UID)
		return nil
	})
}

func currentStatus(s *snapshot, domain string, uid int64) bindResp {
	if findBinding(s, domain, uid) != nil {
		return bindResp{Status: "bound"}
	}
	t := findTicket(s, domain, uid)
	if t == nil {
		return bindResp{Status: "unbound"}
	}
	return bindResp{Status: t.Status, Code: t.Code}
}

func findBinding(s *snapshot, domain string, uid int64) *binding {
	for i := range s.Bindings {
		if s.Bindings[i].Domain == domain && s.Bindings[i].UID == uid {
			return &s.Bindings[i]
		}
	}
	return nil
}

func conflictOpenID(s *snapshot, openid, domain string, uid int64) bool {
	for _, bnd := range s.Bindings {
		if bnd.OpenID == openid && (bnd.Domain != domain || bnd.UID != uid) {
			return true
		}
	}
	return false
}

func findTicket(s *snapshot, domain string, uid int64) *ticket {
	for i := range s.Tickets {
		if s.Tickets[i].Domain == domain && s.Tickets[i].UID == uid {
			return &s.Tickets[i]
		}
	}
	return nil
}

func removeTickets(s *snapshot, domain string, uid int64) {
	out := s.Tickets[:0]
	for _, t := range s.Tickets {
		if t.Domain == domain && t.UID == uid {
			continue
		}
		out = append(out, t)
	}
	s.Tickets = out
}

func newCode(s *snapshot) (string, error) {
	used := map[string]struct{}{}
	for _, t := range s.Tickets {
		used[t.Code] = struct{}{}
	}
	buf := make([]byte, 12)
	for i := 0; i < 32; i++ {
		if _, err := rand.Read(buf); err != nil {
			return "", err
		}
		var b strings.Builder
		for _, n := range buf {
			b.WriteByte('0' + (n % 10))
		}
		c := b.String()
		if _, ok := used[c]; !ok {
			return c, nil
		}
	}
	return "", fmt.Errorf("code")
}
