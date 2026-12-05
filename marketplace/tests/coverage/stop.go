package main

import (
	"os"
	"os/signal"
	"syscall"
)

// Let Go write its coverage counters when Compose stops the instrumented app.
func init() {
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM)
	go func() {
		<-stop
		os.Exit(0)
	}()
}
