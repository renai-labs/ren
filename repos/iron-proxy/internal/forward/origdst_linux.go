//go:build linux

package forward

import (
	"encoding/binary"
	"errors"
	"net"
	"strconv"
	"syscall"
)

// soOriginalDst is SO_ORIGINAL_DST (linux/netfilter_ipv4.h) and
// IP6T_SO_ORIGINAL_DST (linux/netfilter_ipv6/ip6_tables.h).
const soOriginalDst = 80

// OriginalDst says where a connection that nf_tables redirected was going.
// It reads the address that netfilter kept for the connection.
func OriginalDst(conn net.Conn) (string, error) {
	tcp, ok := conn.(*net.TCPConn)
	if !ok {
		return "", errors.New("not a TCP connection")
	}
	raw, err := tcp.SyscallConn()
	if err != nil {
		return "", err
	}
	local, _ := conn.LocalAddr().(*net.TCPAddr) // a TCPConn always has a TCPAddr
	var target string
	var sockErr error
	if err := raw.Control(func(fd uintptr) {
		if local.IP.To4() != nil {
			// The kernel writes a sockaddr_in (16 bytes); IPv6Mreq is a
			// 20-byte buffer that holds it: port at 2..3, address at 4..7.
			var addr *syscall.IPv6Mreq
			addr, sockErr = syscall.GetsockoptIPv6Mreq(int(fd), syscall.IPPROTO_IP, soOriginalDst)
			if sockErr == nil {
				b := addr.Multiaddr
				target = net.JoinHostPort(net.IP(b[4:8]).String(), strconv.Itoa(int(binary.BigEndian.Uint16(b[2:4]))))
			}
			return
		}
		// The kernel writes a sockaddr_in6 (28 bytes); IPv6MTUInfo starts
		// with one.
		var info *syscall.IPv6MTUInfo
		info, sockErr = syscall.GetsockoptIPv6MTUInfo(int(fd), syscall.IPPROTO_IPV6, soOriginalDst)
		if sockErr == nil {
			port := make([]byte, 2)
			binary.NativeEndian.PutUint16(port, info.Addr.Port)
			target = net.JoinHostPort(net.IP(info.Addr.Addr[:]).String(), strconv.Itoa(int(binary.BigEndian.Uint16(port))))
		}
	}); err != nil {
		return "", err
	}
	return target, sockErr
}
