package staff

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"time"

	"golang.org/x/crypto/ssh"
)

// Each authenticated SSH connection gets a separate in-memory HTTP server.
// No TCP socket is opened for that server and no requested address is dialled.
func (d Directory) Serve(ctx context.Context, ln net.Listener, handler func(Account) http.Handler) error {
	key, err := d.HostKey()
	if err != nil {
		return err
	}
	algorithms := ssh.SupportedAlgorithms()
	cfg := &ssh.ServerConfig{
		Config:       ssh.Config{KeyExchanges: algorithms.KeyExchanges, Ciphers: algorithms.Ciphers, MACs: algorithms.MACs},
		MaxAuthTries: 3, PublicKeyAuthAlgorithms: []string{ssh.KeyAlgoED25519},
		PublicKeyCallback: func(m ssh.ConnMetadata, k ssh.PublicKey) (*ssh.Permissions, error) {
			a, err := d.Lookup(m.User())
			if err != nil || a.Key != ssh.FingerprintSHA256(k) {
				return nil, errors.New("access denied")
			}
			return &ssh.Permissions{Extensions: map[string]string{"key": a.Key}}, nil
		},
	}
	cfg.AddHostKey(key)
	defer ln.Close()
	stop := context.AfterFunc(ctx, func() { ln.Close() })
	defer stop()
	slots := make(chan struct{}, 16)
	// Separate bounded handshake budget, shared by this private listener.
	attempts := time.NewTicker(250 * time.Millisecond)
	defer attempts.Stop()
	for {
		tcp, err := ln.Accept()
		if err != nil {
			return err
		}
		select {
		case slots <- struct{}{}:
		default:
			tcp.Close()
			continue
		}
		select {
		case <-ctx.Done():
			tcp.Close()
			return ctx.Err()
		case <-attempts.C:
		}
		go func() {
			defer func() { <-slots }()
			defer tcp.Close()
			stop := context.AfterFunc(ctx, func() { tcp.Close() })
			defer stop()
			tcp.SetDeadline(time.Now().Add(12 * time.Second))
			conn, channels, reqs, err := ssh.NewServerConn(tcp, cfg)
			if err != nil {
				slog.Warn("staff SSH connection rejected")
				return
			}
			defer conn.Close()
			tcp.SetDeadline(time.Now().Add(8 * time.Hour))
			go ssh.DiscardRequests(reqs)
			a, err := d.Lookup(conn.User())
			if err != nil || a.Key != conn.Permissions.Extensions["key"] {
				return
			}
			l := &channelListener{conn, channels, make(chan struct{}, 32)}
			server := http.Server{Handler: handler(a), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second,
				WriteTimeout: 45 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
			defer server.Close()
			_ = server.Serve(l)
		}()
	}
}

type channelListener struct {
	conn     *ssh.ServerConn
	channels <-chan ssh.NewChannel
	slots    chan struct{}
}

func (l *channelListener) Addr() net.Addr { return l.conn.LocalAddr() }
func (l *channelListener) Close() error   { return l.conn.Close() }
func (l *channelListener) Accept() (net.Conn, error) {
	for incoming := range l.channels {
		var req struct {
			Host       string
			Port       uint32
			Origin     string
			OriginPort uint32
		}
		if incoming.ChannelType() != "direct-tcpip" || ssh.Unmarshal(incoming.ExtraData(), &req) != nil ||
			req.Host != "127.0.0.1" || req.Port != 3100 {
			incoming.Reject(ssh.Prohibited, "only the seller cabinet is available")
			continue
		}
		select {
		case l.slots <- struct{}{}:
		default:
			incoming.Reject(ssh.ResourceShortage, "too many requests")
			continue
		}
		ch, requests, err := incoming.Accept()
		if err != nil {
			<-l.slots
			continue
		}
		go ssh.DiscardRequests(requests)
		// net.Pipe supplies the read/write deadlines net/http requires.
		client, server := net.Pipe()
		go func() {
			defer func() { <-l.slots }()
			defer ch.Close()
			defer client.Close()
			go func() { io.Copy(client, ch); client.Close() }()
			io.Copy(ch, client)
		}()
		return server, nil
	}
	return nil, net.ErrClosed
}
