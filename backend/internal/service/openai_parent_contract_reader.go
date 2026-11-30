//go:build !openai_parent_writer

package service

// The default and rollback builds can resolve existing v1 parents.
const openAIHTTPParentWriter = false
