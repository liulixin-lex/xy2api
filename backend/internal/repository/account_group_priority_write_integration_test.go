//go:build integration

package repository

import "testing"

// 使用真实连接池而非 testEntTx：受限 Key 路径需要自己开事务，才能验证写入复用该事务、不会自死锁。
func TestAccountGroupPriorityWriteIntegration(t *testing.T) {
	runAccountGroupPriorityWrite(t, integrationEntClient, integrationDB)
}
