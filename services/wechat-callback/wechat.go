package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"unicode"
)

// wechatPKCS7Block is the PKCS#7 block size used by WeChat's official
// WXBizMsgCrypt (PKCS7Encoder.block_size = 32). AES-CBC itself still uses
// 16-byte cipher blocks and IV = key[:16]; the padded length is a multiple
// of 32 (hence also of 16). Rejecting pad > 16 is a common interoperability bug.
const wechatPKCS7Block = 32

var (
	errBadSignature = errors.New("bad_signature")
	errBadRequest   = errors.New("bad_request")
	errDecrypt      = errors.New("decrypt")
	errAppID        = errors.New("appid_mismatch")
)

func sha1Hex(parts ...string) string {
	arr := append([]string{}, parts...)
	sort.Strings(arr)
	h := sha1.New()
	io.WriteString(h, strings.Join(arr, ""))
	return fmt.Sprintf("%x", h.Sum(nil))
}

func verifySignature(token, timestamp, nonce, signature string) bool {
	if token == "" || timestamp == "" || nonce == "" || signature == "" {
		return false
	}
	return sha1Hex(token, timestamp, nonce) == strings.ToLower(signature)
}

func verifyMsgSignature(token, timestamp, nonce, encrypt, msgSignature string) bool {
	if token == "" || timestamp == "" || nonce == "" || encrypt == "" || msgSignature == "" {
		return false
	}
	want := strings.ToLower(msgSignature)
	if sha1Hex(token, timestamp, nonce, encrypt) == want {
		return true
	}
	// WeChat usually signs the compact Encrypt value; accept a whitespace-stripped form too.
	compact := compactBase64(encrypt)
	if compact != encrypt && sha1Hex(token, timestamp, nonce, compact) == want {
		return true
	}
	return false
}

func aesKeyFromEncoding(encodingAESKey string) ([]byte, error) {
	if len(encodingAESKey) != 43 {
		return nil, errBadRequest
	}
	raw, err := base64.StdEncoding.DecodeString(encodingAESKey + "=")
	if err != nil || len(raw) != 32 {
		return nil, errBadRequest
	}
	return raw, nil
}

func compactBase64(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)
}

func decodeWechatBase64(s string) ([]byte, error) {
	compact := compactBase64(s)
	if compact == "" {
		return nil, errDecrypt
	}
	if m := len(compact) % 4; m != 0 {
		compact += strings.Repeat("=", 4-m)
	}
	raw, err := base64.StdEncoding.DecodeString(compact)
	if err != nil {
		return nil, errDecrypt
	}
	return raw, nil
}

func pkcs7Pad(data []byte, block int) []byte {
	pad := block - (len(data) % block)
	if pad == 0 {
		pad = block
	}
	return append(data, bytes.Repeat([]byte{byte(pad)}, pad)...)
}

func pkcs7Unpad(data []byte, block int) ([]byte, error) {
	if len(data) == 0 || len(data)%block != 0 {
		return nil, errDecrypt
	}
	pad := int(data[len(data)-1])
	if pad == 0 || pad > block || pad > len(data) {
		return nil, errDecrypt
	}
	for i := len(data) - pad; i < len(data); i++ {
		if data[i] != byte(pad) {
			return nil, errDecrypt
		}
	}
	return data[:len(data)-pad], nil
}

// pkcs7UnpadWechat accepts official 32-byte PKCS#7 padding (pad 1..32).
// It does not require the ciphertext length to be a multiple of 32, only of
// the AES block size (16), so messages padded to 16 still decrypt.
func pkcs7UnpadWechat(data []byte) ([]byte, error) {
	if len(data) == 0 || len(data)%aes.BlockSize != 0 {
		return nil, errDecrypt
	}
	pad := int(data[len(data)-1])
	if pad < 1 || pad > wechatPKCS7Block || pad > len(data) {
		return nil, errDecrypt
	}
	for i := len(data) - pad; i < len(data); i++ {
		if data[i] != byte(pad) {
			return nil, errDecrypt
		}
	}
	return data[:len(data)-pad], nil
}

func encryptWechat(plain, appID string, key []byte) (string, error) {
	rand16 := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, rand16); err != nil {
		return "", err
	}
	return encryptWechatWithRand(plain, appID, key, rand16)
}

func encryptWechatWithRand(plain, appID string, key, rand16 []byte) (string, error) {
	if len(key) != 32 || len(rand16) != 16 {
		return "", errDecrypt
	}
	msg := []byte(plain)
	buf := make([]byte, 0, 16+4+len(msg)+len(appID)+wechatPKCS7Block)
	buf = append(buf, rand16...)
	lenb := make([]byte, 4)
	binary.BigEndian.PutUint32(lenb, uint32(len(msg)))
	buf = append(buf, lenb...)
	buf = append(buf, msg...)
	buf = append(buf, []byte(appID)...)
	buf = pkcs7Pad(buf, wechatPKCS7Block)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	out := make([]byte, len(buf))
	cipher.NewCBCEncrypter(block, key[:16]).CryptBlocks(out, buf)
	return base64.StdEncoding.EncodeToString(out), nil
}

func decryptWechat(cipherB64, appID string, key []byte) (string, error) {
	if len(key) != 32 {
		return "", errDecrypt
	}
	raw, err := decodeWechatBase64(cipherB64)
	if err != nil || len(raw) < aes.BlockSize || len(raw)%aes.BlockSize != 0 {
		return "", errDecrypt
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	plain := make([]byte, len(raw))
	cipher.NewCBCDecrypter(block, key[:16]).CryptBlocks(plain, raw)
	plain, err = pkcs7UnpadWechat(plain)
	if err != nil {
		return "", err
	}
	if len(plain) < 20 {
		return "", errDecrypt
	}
	msgLen := binary.BigEndian.Uint32(plain[16:20])
	if 20+int(msgLen) > len(plain) {
		return "", errDecrypt
	}
	msg := plain[20 : 20+msgLen]
	gotApp := string(plain[20+msgLen:])
	if appID != "" && gotApp != appID {
		return "", errAppID
	}
	return string(msg), nil
}

type inboundXML struct {
	XMLName      xml.Name `xml:"xml"`
	Encrypt      string   `xml:"Encrypt"`
	ToUserName   string   `xml:"ToUserName"`
	FromUserName string   `xml:"FromUserName"`
	CreateTime   int64    `xml:"CreateTime"`
	MsgType      string   `xml:"MsgType"`
	Content      string   `xml:"Content"`
	MsgID        string   `xml:"MsgId"`
	Event        string   `xml:"Event"`
	EventKey     string   `xml:"EventKey"`
}

func parseXML(body []byte) (*inboundXML, error) {
	var m inboundXML
	dec := xml.NewDecoder(bytes.NewReader(body))
	if err := dec.Decode(&m); err != nil {
		return nil, errBadRequest
	}
	return &m, nil
}

func parseEnvelope(body []byte) (*inboundXML, error) {
	trim := bytes.TrimSpace(body)
	if len(trim) >= 3 && trim[0] == '\xef' && trim[1] == '\xbb' && trim[2] == '\xbf' {
		trim = bytes.TrimSpace(trim[3:])
	}
	if len(trim) > 0 && trim[0] == '{' {
		var j struct {
			ToUserName   string `json:"ToUserName"`
			FromUserName string `json:"FromUserName"`
			CreateTime   int64  `json:"CreateTime"`
			MsgType      string `json:"MsgType"`
			Content      string `json:"Content"`
			Encrypt      string `json:"Encrypt"`
			MsgID        string `json:"MsgId"`
			Event        string `json:"Event"`
			EventKey     string `json:"EventKey"`
		}
		if err := json.Unmarshal(trim, &j); err != nil {
			return nil, errBadRequest
		}
		return &inboundXML{
			Encrypt:      j.Encrypt,
			ToUserName:   j.ToUserName,
			FromUserName: j.FromUserName,
			CreateTime:   j.CreateTime,
			MsgType:      j.MsgType,
			Content:      j.Content,
			MsgID:        j.MsgID,
			Event:        j.Event,
			EventKey:     j.EventKey,
		}, nil
	}
	return parseXML(trim)
}
