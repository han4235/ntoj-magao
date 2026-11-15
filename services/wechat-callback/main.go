package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	selftest := flag.Bool("selftest", false, "run local signature/AES/bind checks against LISTEN_ADDR")
	flag.Parse()
	cfg := loadConfig()
	if *selftest {
		if err := runSelfTest(cfg); err != nil {
			fmt.Fprintf(os.Stderr, "selftest failed: %s\n", err.Error())
			os.Exit(1)
		}
		fmt.Println("selftest ok")
		return
	}
	if err := serve(cfg); err != nil {
		fmt.Fprintf(os.Stderr, "exit: %s\n", err.Error())
		os.Exit(1)
	}
}
