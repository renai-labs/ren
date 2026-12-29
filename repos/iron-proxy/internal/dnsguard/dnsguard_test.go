package dnsguard

import (
	"net"
	"net/netip"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNew_RejectsBareIPs(t *testing.T) {
	tests := []string{
		"1.2.3.4",
		"169.254.169.254",
		"::1",
		"fd00:ec2::254",
	}
	for _, in := range tests {
		t.Run(in, func(t *testing.T) {
			_, err := New([]string{in})
			require.Error(t, err)
			require.Contains(t, err.Error(), "must be CIDR notation")
		})
	}
}

func TestNew_RejectsMalformed(t *testing.T) {
	tests := []string{
		"not-an-ip/24",
		"999.999.999.999/32",
		"10.0.0.0/99",
		"  ",
	}
	for _, in := range tests {
		t.Run(in, func(t *testing.T) {
			_, err := New([]string{in})
			require.Error(t, err)
		})
	}
}

func TestNew_AcceptsValid(t *testing.T) {
	g, err := New([]string{
		"169.254.169.254/32",
		"127.0.0.0/8",
		"::1/128",
		"fd00:ec2::254/128",
		"10.0.0.0/8",
	})
	require.NoError(t, err)
	require.NotNil(t, g)
}

func TestDefaultDenyCIDRsBlockMetadataAddresses(t *testing.T) {
	guard, err := New(DefaultDenyCIDRs)
	require.NoError(t, err)

	for _, address := range []string{
		"169.254.169.254",
		"fd00:ec2::254",
		"fd20:ce::254",
	} {
		t.Run(address, func(t *testing.T) {
			require.True(t, guard.IsDenied(netip.MustParseAddr(address)))
		})
	}
}

func TestContainsMetadataAddress(t *testing.T) {
	tests := []struct {
		name     string
		prefix   string
		contains bool
	}{
		{name: "IPv4 metadata", prefix: "169.254.169.254/32", contains: true},
		{name: "AWS IPv6 metadata", prefix: "fd00::/8", contains: true},
		{name: "GCP IPv6 metadata", prefix: "fd20:ce::/64", contains: true},
		{name: "unrelated private IPv4", prefix: "10.0.0.0/8", contains: false},
		{name: "unrelated unique local IPv6", prefix: "fd12:3456::/48", contains: false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.contains, ContainsMetadataAddress(netip.MustParsePrefix(tc.prefix)))
		})
	}
}

func TestNew_NilAndEmpty(t *testing.T) {
	g, err := New(nil)
	require.NoError(t, err)
	require.False(t, g.IsDenied(netip.MustParseAddr("169.254.169.254")))

	g, err = New([]string{})
	require.NoError(t, err)
	require.False(t, g.IsDenied(netip.MustParseAddr("127.0.0.1")))
}

func TestIsDenied(t *testing.T) {
	g, err := New([]string{
		"169.254.169.254/32",
		"127.0.0.0/8",
		"::1/128",
	})
	require.NoError(t, err)

	denied := []string{
		"169.254.169.254",
		"127.0.0.1",
		"127.255.255.254",
		"::1",
	}
	for _, ip := range denied {
		t.Run("denied/"+ip, func(t *testing.T) {
			require.True(t, g.IsDenied(netip.MustParseAddr(ip)))
		})
	}

	allowed := []string{
		"169.254.169.253",
		"169.254.170.0",
		"128.0.0.0",
		"8.8.8.8",
		"::2",
		"2001:db8::1",
	}
	for _, ip := range allowed {
		t.Run("allowed/"+ip, func(t *testing.T) {
			require.False(t, g.IsDenied(netip.MustParseAddr(ip)))
		})
	}
}

func TestIsDenied_4in6Mapped(t *testing.T) {
	g, err := New([]string{"127.0.0.0/8"})
	require.NoError(t, err)

	mapped := netip.MustParseAddr("::ffff:127.0.0.1")
	require.True(t, g.IsDenied(mapped))
}

func TestDialControl_DenyAndAllow(t *testing.T) {
	g, err := New([]string{"127.0.0.0/8", "169.254.169.254/32"})
	require.NoError(t, err)

	t.Run("denied ipv4", func(t *testing.T) {
		err := g.DialControl("tcp", "127.0.0.1:443", nil)
		require.Error(t, err)
		require.True(t, IsDenyError(err))
	})

	t.Run("denied imds", func(t *testing.T) {
		err := g.DialControl("tcp", "169.254.169.254:80", nil)
		require.Error(t, err)
		var de *DenyError
		require.ErrorAs(t, err, &de)
		require.Equal(t, "169.254.169.254", de.Address)
	})

	t.Run("allowed ipv4", func(t *testing.T) {
		require.NoError(t, g.DialControl("tcp", "8.8.8.8:443", nil))
	})

	t.Run("4-in-6 mapped denied", func(t *testing.T) {
		err := g.DialControl("tcp", "[::ffff:127.0.0.1]:443", nil)
		require.Error(t, err)
		require.True(t, IsDenyError(err))
	})

	// Ren: fork change 20.
	t.Run("what is no address denied", func(t *testing.T) {
		for _, address := range []string{"not-an-address", "localhost:80", "10.0.0.256:80", "[::g]:80", "/run/service.sock", "127.1:80"} {
			require.ErrorContains(t, g.DialControl("tcp", address, nil), "not an IP address")
		}
		require.True(t, g.IsDenied(netip.Addr{}))
	})
}

// Ren: a zone does not change which address is dialed.
func TestGuard_IgnoresTheZone(t *testing.T) {
	g, err := NewWithAllow([]string{"127.0.0.0/8", "::1/128", "fd00::/8"}, []string{"fd00:1::/32"})
	require.NoError(t, err)

	for _, ip := range []string{"::1%1", "::1%lo0", "::ffff:127.0.0.1%1", "127.0.0.1%1", "fd00:ec2::254%eth0"} {
		t.Run("denied/"+ip, func(t *testing.T) {
			require.True(t, IsDenyError(g.DialControl("tcp6", net.JoinHostPort(ip, "80"), nil)))
		})
	}
	for _, ip := range []string{"fe80::1%eth0", "fd00:1::1%eth0"} {
		t.Run("allowed/"+ip, func(t *testing.T) {
			require.NoError(t, g.DialControl("tcp6", net.JoinHostPort(ip, "80"), nil))
		})
	}
	require.True(t, g.IsDenied(netip.MustParseAddr("::1%lo0")))
}

// Ren: fork change 20.
func TestGuard_ChecksTheAddressAConnectionEndsAt(t *testing.T) {
	g, err := NewWithAllow([]string{"127.0.0.0/8", "::1/128", "10.0.0.0/8", "169.254.169.254/32"}, []string{"10.1.0.0/16"})
	require.NoError(t, err)

	denied := []string{
		"", "0.0.0.0", "0.1.2.3", "::", "::%1", "::ffff:0.0.0.0", "::ffff:169.254.169.254", "10.0.0.1%1",
		"::127.0.0.1", "::10.0.0.1", "64:ff9b::10.0.0.1", "64:ff9b::a9fe:a9fe", "2002:a00:1::1", "2002:7f00:1::%1",
	}
	for _, host := range denied {
		t.Run("denied/"+host, func(t *testing.T) {
			require.True(t, IsDenyError(g.DialControl("tcp", net.JoinHostPort(host, "80"), nil)))
		})
	}
	allowed := []string{"8.8.8.8", "10.1.0.1", "::ffff:10.1.0.1", "64:ff9b::8.8.8.8", "64:ff9b::10.1.0.1", "2002:808:808::1", "2001:db8::1"}
	for _, host := range allowed {
		t.Run("allowed/"+host, func(t *testing.T) {
			require.NoError(t, g.DialControl("tcp", net.JoinHostPort(host, "80"), nil))
		})
	}
}

func TestGuard_WithoutLoopbackLetsTheUnspecifiedAddressPass(t *testing.T) {
	g, err := New([]string{"10.0.0.0/8"})
	require.NoError(t, err)
	for _, host := range []string{"", "0.0.0.0", "::", "127.0.0.1", "::1"} {
		require.NoError(t, g.DialControl("tcp", net.JoinHostPort(host, "80"), nil))
	}
}

func TestDialControl_EmptyGuardNoop(t *testing.T) {
	g, err := New(nil)
	require.NoError(t, err)
	require.NoError(t, g.DialControl("tcp", "127.0.0.1:443", nil))
	require.NoError(t, g.DialControl("tcp", "not-an-address", nil))
}

func TestDialControl_NilGuardNoop(t *testing.T) {
	var g *Guard
	require.NoError(t, g.DialControl("tcp", "127.0.0.1:443", nil))
}

func TestNewWithAllow_AllowedPrefixOverridesDeny(t *testing.T) {
	g, err := NewWithAllow(
		[]string{"169.254.169.254/32", "10.0.0.0/8", "172.16.0.0/12"},
		[]string{"172.31.100.0/27", "172.31.100.32/27"},
	)
	require.NoError(t, err)

	for _, address := range []string{"172.31.100.5", "172.31.100.63"} {
		t.Run("allowed/"+address, func(t *testing.T) {
			require.False(t, g.IsDenied(netip.MustParseAddr(address)))
			require.NoError(t, g.DialControl("tcp", address+":443", nil))
		})
	}

	for _, address := range []string{"172.31.100.64", "172.31.0.1", "10.1.2.3", "169.254.169.254"} {
		t.Run("denied/"+address, func(t *testing.T) {
			require.True(t, g.IsDenied(netip.MustParseAddr(address)))
			require.True(t, IsDenyError(g.DialControl("tcp", address+":443", nil)))
		})
	}

	t.Run("4-in-6 mapped allowed", func(t *testing.T) {
		require.NoError(t, g.DialControl("tcp", "[::ffff:172.31.100.5]:443", nil))
	})
}

func TestNewWithAllow_MetadataStaysDenied(t *testing.T) {
	g, err := NewWithAllow(
		[]string{"169.254.169.254/32", "fd00:ec2::254/128", "169.254.0.0/16"},
		[]string{"169.254.0.0/16"},
	)
	require.Error(t, err, "an allow prefix that holds a metadata address is refused at build time")
	require.Nil(t, g)

	g, err = NewWithAllow(
		[]string{"169.254.169.254/32", "fd00:ec2::254/128", "fd00::/8"},
		[]string{"fd00:ec2::/64"},
	)
	require.Error(t, err)
	require.Nil(t, g)
}

func TestNewWithAllow_RejectsBadAllow(t *testing.T) {
	for _, in := range []string{"172.31.100.5", "nope/24", " "} {
		t.Run(in, func(t *testing.T) {
			_, err := NewWithAllow(nil, []string{in})
			require.Error(t, err)
		})
	}
}

func TestValidateAllowCIDRs(t *testing.T) {
	require.NoError(t, ValidateAllowCIDRs([]string{"172.31.100.0/27"}))
	require.Error(t, ValidateAllowCIDRs([]string{"172.31.100.5"}))
	require.Error(t, ValidateAllowCIDRs([]string{"169.254.0.0/16"}))
	require.Error(t, ValidateAllowCIDRs([]string{"::/0"}))
}
