package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type ticket struct {
	Code      string `json:"code"`
	Domain    string `json:"domain"`
	UID       int64  `json:"uid"`
	ExpiresAt int64  `json:"expires_at"`
	OpenID    string `json:"openid,omitempty"`
	Status    string `json:"status"` // waiting | pending | conflict
}

type binding struct {
	Domain  string `json:"domain"`
	UID     int64  `json:"uid"`
	OpenID  string `json:"openid"`
	BoundAt int64  `json:"bound_at"`
}

type snapshot struct {
	Tickets  []ticket  `json:"tickets"`
	Bindings []binding `json:"bindings"`
}

type store struct {
	mu   sync.Mutex
	path string
	data snapshot
}

func openStore(path string) (*store, error) {
	s := &store{path: path}
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return nil, err
	}
	if len(b) == 0 {
		return s, nil
	}
	if err := json.Unmarshal(b, &s.data); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *store) persist() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *store) bindingByOpenID(openid string) (string, int64, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, b := range s.data.Bindings {
		if b.OpenID == openid && b.UID > 0 && b.Domain != "" {
			return b.Domain, b.UID, true
		}
	}
	return "", 0, false
}

func (s *store) boundUIDs(domain string, uids []int64) []int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	want := map[int64]struct{}{}
	for _, uid := range uids {
		if uid > 0 {
			want[uid] = struct{}{}
		}
	}
	out := make([]int64, 0)
	seen := map[int64]struct{}{}
	for _, b := range s.data.Bindings {
		if b.Domain != domain || b.UID <= 0 {
			continue
		}
		if _, ok := want[b.UID]; !ok {
			continue
		}
		if _, ok := seen[b.UID]; ok {
			continue
		}
		seen[b.UID] = struct{}{}
		out = append(out, b.UID)
	}
	return out
}

func (s *store) openID(domain string, uid int64) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if b := findBinding(&s.data, domain, uid); b != nil {
		return b.OpenID
	}
	return ""
}

func (s *store) do(fn func(*snapshot) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gcLocked(time.Now().Unix())
	if err := fn(&s.data); err != nil {
		return err
	}
	return s.persist()
}

func (s *store) gcLocked(now int64) {
	out := s.data.Tickets[:0]
	for _, t := range s.data.Tickets {
		if t.ExpiresAt >= now {
			out = append(out, t)
		}
	}
	s.data.Tickets = out
}
