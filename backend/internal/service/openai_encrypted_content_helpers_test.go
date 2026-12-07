//go:build unit

package service

// stripHTTPTopLevelEncryptedItems clears every remaining top-level
// reasoning/compaction ciphertext. It is used only after a single-item repair
// was rejected again for another item; nested M3 slots are left untouched.
// With observe it also returns fixed-size type counts for the opaque-state
// record; without it nothing extra is kept.
func stripHTTPTopLevelEncryptedItems(body []byte, observe bool) ([]byte, []string, httpEncryptedItemKindCounts, error) {
	return stripHTTPTopLevelEncryptedItemsWithProtection(body, observe, false)
}

func openAIEncryptedContentRepairBody(body, payload []byte) (httpRejectedEncryptedItem, error) {
	return selectHTTPRejectedEncryptedItem(body, payload)
}
