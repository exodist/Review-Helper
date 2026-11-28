package store

import (
	"errors"

	"github.com/exodist/Review-Helper/go/internal/git"
)

// Target is what a review's base and head resolve to: the commits under
// review, oldest first, and the revision they start from.
type Target struct {
	Start   string
	Head    string
	Commits []git.Commit
}

// Target resolves the review's base and head. With a base the review
// covers base..head, starting where head left base; without one, head
// alone, starting from its first parent.
func (s *Store) Target() (Target, error) {
	review, err := s.Review()
	if err != nil {
		return Target{}, err
	}
	if review.Head == "" {
		return Target{}, errors.New("review.json has no 'head'")
	}
	repo := s.repo
	head, err := repo.Resolve(review.Head)
	if err != nil {
		return Target{}, err
	}
	t := Target{Head: head}
	if review.Base != nil {
		base, err := repo.Resolve(*review.Base)
		if err != nil {
			return Target{}, err
		}
		if t.Start, err = repo.MergeBase(base, head); err != nil {
			return Target{}, err
		}
		if t.Commits, err = repo.Commits(base, head); err != nil {
			return Target{}, err
		}
	} else {
		parents, err := repo.Parents(head)
		if err != nil {
			return Target{}, err
		}
		if len(parents) > 0 {
			t.Start = parents[0]
		}
		t.Commits = []git.Commit{{Revision: head, Parents: parents}}
	}
	if t.Start == "" {
		if t.Start, err = repo.EmptyRevision(); err != nil {
			return Target{}, err
		}
	}
	return t, nil
}
