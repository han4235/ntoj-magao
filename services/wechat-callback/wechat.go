package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
)

var (
	errBadSignature = errors.New("bad_signature")
	errBadRequest   = errors.New("bad_request")
	errDecrypt      = errors.New("decrypt")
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
	return sha1Hex(token, timestamp, nonce, encrypt) == strings.ToLower(msgSignature)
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

func encryptWechat(plain, appID string, key []byte) (string, error) {
	if len(key) != 32 {
		return "", errDecrypt
	}
	rand16 := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, rand16); err != nil {
		return "", err
	}
	msg := []byte(plain)
	buf := make([]byte, 0, 16+4+len(msg)+len(appID))
	buf = append(buf, rand16...)
	lenb := make([]byte, 4)
	binary.BigEndian.PutUint32(lenb, uint32(len(msg)))
	buf = append(buf, lenb...)
	buf = append(buf, msg...)
	buf = append(buf, []byte(appID)...)
	buf = pkcs7Pad(buf, aes.BlockSize)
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
	raw, err := base64.StdEncoding.DecodeString(cipherB64)
	if err != nil || len(raw) < aes.BlockSize || len(raw)%aes.BlockSize != 0 {
		return "", errDecrypt
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	plain := make([]byte, len(raw))
	cipher.NewCBCDecrypter(block, key[:16]).CryptBlocks(plain, raw)
	plain, err = pkcs7Unpad(plain, aes.BlockSize)
	if err != nil {
		return "", err
	}
	if len(plain) < 20 {
		return "", errDecrypt
	}
	msgLen := binary.BigEndian.Uint32(plain[16:20])
	if int(msgLen) < 0 || 20+int(msgLen) > len(plain) {
		return "", errDecrypt
	}
	msg := plain[20 : 20+msgLen]
	gotApp := string(plain[20+msgLen:])
	if appID != "" && gotApp != appID {
		return "", errDecrypt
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
}

func parseXML(body []byte) (*inboundXML, error) {
	var m inboundXML
	dec := xml.NewDecoder(bytes.NewReader(body))
	if err := dec.Decode(&m); err != nil {
		return nil, errBadRequest
	}
	return &m, nil
}
