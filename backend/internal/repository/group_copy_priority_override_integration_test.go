//go:build integration

package repository

import "testing"

// 在事务内运行，测试结束自动回滚；scheduler_outbox 与 priority_override 列由集成库的迁移提供。
func TestGroupCopyPriorityOverrideIntegration(t *testing.T) {
	tx := testEntTx(t)
	runGroupCopyPriorityOverride(t, tx.Client(), tx)
}
