CGO_ENABLED := 0
export CGO_ENABLED

.PHONY: build test race vet fmt run scan clean

build:
	go build ./cmd/clipsmash

test:
	go test ./...

race:
	go test -race ./...

vet:
	go vet ./...

fmt:
	gofmt -l -w .

run:
	go run ./cmd/clipsmash serve

scan:
	go run ./cmd/clipsmash scan

clean:
	go clean ./...
