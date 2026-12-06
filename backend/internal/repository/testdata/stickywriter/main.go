package main

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"strconv"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/repository"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

func main() {
	ctx := context.Background()
	group, err := strconv.ParseInt(os.Args[2], 10, 64)
	if err != nil {
		panic(err)
	}
	target, err := strconv.ParseInt(os.Args[4], 10, 64)
	if err != nil {
		panic(err)
	}
	client := redis.NewClient(&redis.Options{Addr: os.Args[1]})
	defer func() { _ = client.Close() }()
	gw := service.NewGatewayService(nil, nil, nil, nil, nil, nil, nil, repository.NewGatewayCache(client), &config.Config{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	current, err := gw.GetCachedSessionAccountID(ctx, &group, os.Args[3])
	if err != nil {
		panic(err)
	}
	fmt.Println(current)
	if !bufio.NewScanner(os.Stdin).Scan() {
		panic("missing release")
	}
	if err = gw.BindStickySession(ctx, &group, os.Args[3], target); err != nil {
		panic(err)
	}
}
