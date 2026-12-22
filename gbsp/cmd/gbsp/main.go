// Command gbsp is the hub: it serves every game plugin's client and state to browsers on the LAN.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"
	"time"

	"gbsp/core"
	animalwell "gbsp/games/animal-well"
	bigwalk "gbsp/games/big-walk"
	"gbsp/games/control"
	cyberpunk2077 "gbsp/games/cyberpunk-2077"
	deeprockgalactic "gbsp/games/deep-rock-galactic"
	"gbsp/games/demo"
	"gbsp/games/noita"
)

// One to a line, so that two branches adding a game do not collide.
var games = []core.Game{
	animalwell.Game,
	bigwalk.Game,
	control.Game,
	cyberpunk2077.Game,
	deeprockgalactic.Game,
	noita.Game,
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	interrupted, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	configPath := flag.String("config", core.DefaultConfigPath(), "config file")
	port := flag.Int("port", 0, "port to listen on, overriding the config's (default 8787)")
	clientDirs := map[string]string{}
	flag.Func("client", "`id=folder`: serve that game's client from folder instead of the embedded copy; repeatable", func(value string) error {
		id, dir, ok := strings.Cut(value, "=")
		if !ok {
			return errors.New("want id=folder")
		}
		clientDirs[id] = dir
		return nil
	})
	demoOn := flag.Bool("demo", false, "also serve the demo game: the one whose install folder games.demo.install in the config or a launcher gives, otherwise a simulated one, played in a temporary folder until the hub stops (which then replaces a games.demo.profile set without an install)")
	demoSpeed := flag.Float64("demo-speed", 1, "how many times faster than real time the demo's simulated clock runs: above 0, and capped at 100")
	flag.Parse()
	if math.IsNaN(*demoSpeed) || math.IsInf(*demoSpeed, 0) || *demoSpeed <= 0 {
		return fmt.Errorf("-demo-speed %v: want a finite number above 0", *demoSpeed)
	}
	*demoSpeed = min(*demoSpeed, maxDemoSpeed)

	cfg, err := core.LoadConfig(*configPath)
	if err != nil {
		return fmt.Errorf("%s: %w", *configPath, err)
	}
	if *port != 0 {
		cfg.Port = *port
	}
	hubGames, folders, demoStatus := games, cfg.Folders(), ""
	if *demoOn {
		hubGames = append(slices.Clone(games), demo.Game)
	}
	if args := flag.Args(); len(args) > 0 {
		if args[0] != "adapter" {
			return fmt.Errorf("unknown command %q; %s", args[0], adapterUsage)
		}
		return adapterCommand{games: hubGames, rerun: rerun(*demoOn), folders: findFolders(cfg), config: *configPath, savesOnly: cfg.SavesOnly()}.run(args)
	}
	if *demoOn {
		var stop func()
		folders, demoStatus, stop, err = setUpDemo(cfg, *demoSpeed)
		if err != nil {
			return err
		}
		defer stop()
	}
	for id := range clientDirs {
		if !slices.ContainsFunc(hubGames, func(g core.Game) bool { return g.ID == id }) {
			return fmt.Errorf("-client %s: this hub serves no game with that id (the demo needs -demo)", id)
		}
	}
	hub := core.Hub{Games: hubGames, Outside: cfg.Outside, Folders: folders, SavesOnly: cfg.SavesOnly(), ClientDirs: clientDirs, Finders: core.Finders()}
	handler, err := hub.Handler()
	if errors.Is(err, core.ErrInConfig) {
		return fmt.Errorf("%s: %w", *configPath, err)
	} else if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", fmt.Sprintf(":%d", cfg.Port))
	if err != nil {
		return err
	}
	url := func(ip net.IP) string {
		return fmt.Sprintf("http://%s/", net.JoinHostPort(ip.String(), fmt.Sprint(cfg.Port)))
	}
	if *demoOn {
		fmt.Printf("%s running at http://localhost:%d/demo/\n", demoStatus, cfg.Port)
	}
	fmt.Println("GBSP is ready. Open it on a device on this network:")
	ips := lanAddresses()
	for _, ip := range ips {
		fmt.Println("  " + url(ip))
	}
	if len(ips) > 0 {
		scan := url(scanAddress(ips))
		qr, err := qrCode(scan)
		if err != nil {
			log.Printf("no QR code for %s: %v", scan, err)
		} else {
			fmt.Printf("Or scan this for %s:\n%s", scan, qr)
		}
	}
	srv := newServer(handler)
	served := make(chan error, 1)
	go func() { served <- srv.Serve(listener) }()
	select {
	case <-interrupted.Done():
		return srv.Close()
	case err := <-served:
		return err
	}
}

// rerun is the start of a command line that runs gbsp again on the same config and games.
func rerun(demoOn bool) string {
	line := "gbsp"
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "config" {
			line += " -config " + quoteIfSpaced(f.Value.String())
		}
	})
	if demoOn {
		line += " -demo"
	}
	return line
}

func quoteIfSpaced(arg string) string {
	if strings.ContainsAny(arg, " \t") {
		return `"` + arg + `"`
	}
	return arg
}

var headerTimeout, idleTimeout = 10 * time.Second, time.Minute

// newServer sets no WriteTimeout: it would cut off an event stream, which stays open for as
// long as the page does.
func newServer(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: headerTimeout, IdleTimeout: idleTimeout}
}

// scanAddress prefers a home-network address, which is what a phone on the same Wi-Fi can reach;
// the others are often a VPN or a container bridge.
func scanAddress(ips []net.IP) net.IP {
	for _, ip := range ips {
		if ip4 := ip.To4(); ip4[0] == 10 || ip4[0] == 192 && ip4[1] == 168 {
			return ip
		}
	}
	return ips[0]
}

func lanAddresses() []net.IP {
	var ips []net.IP
	interfaces, _ := net.Interfaces()
	for _, nic := range interfaces {
		if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := nic.Addrs()
		for _, addr := range addrs {
			if ipNet, ok := addr.(*net.IPNet); ok && ipNet.IP.To4() != nil {
				ips = append(ips, ipNet.IP)
			}
		}
	}
	return ips
}
