; z3 verify/lookahead.smt2   (expected: unsat, unsat, sat, unsat, unsat)
; A spelling is an opaque identity, so "0" and "-0" are distinct. A FIRST
; set contains two possible class keys and a set of exact literal keys.
(declare-datatype Token ((id (name Int)) (num (digits Int)) (sym (symbol Int))))
(declare-datatype First ((first (ids Bool) (nums Bool) (literals (Array Token Bool)))))
(define-fun literal ((s First) (t Token)) Bool (select (literals s) t))
(define-fun accepts ((s First) (t Token)) Bool
  (or (literal s t) (and (ids s) ((_ is id) t)) (and (nums s) ((_ is num) t))))

(declare-const a First)
(declare-const b First)
; Any finite grammar leaves an unmentioned spelling in each infinite class.
; Rename those spellings to 0. Symbols have no wildcard.
(define-fun mentioned ((t Token)) Bool (or (literal a t) (literal b t)))
(assert (not (mentioned (id 0))))
(assert (not (mentioned (num 0))))

; Alternatives: equal class keys, or a literal accepted by the other side.
(define-fun conflict () Bool
  (or (and (ids a) (ids b)) (and (nums a) (nums b))
      (exists ((t Token))
        (or (and (literal a t) (accepts b t))
            (and (literal b t) (accepts a t))))))
(push)
(assert (xor conflict (exists ((t Token)) (and (accepts a t) (accepts b t)))))
(check-sat)
(pop)

; A* B: all required class keys must be repeated as classes. In contrast,
; each required literal may be swallowed by either a literal or a class.
(define-fun blocked () Bool
  (and (=> (ids b) (ids a)) (=> (nums b) (nums a))
       (forall ((t Token)) (=> (literal b t) (accepts a t)))))
(push)
(assert (xor blocked (forall ((t Token)) (=> (accepts b t) (accepts a t)))))
(check-sat)
(pop)

; For test/lookahead.test.mjs the only literal keys are if, _x-2, -7, 42,
; 😀 and -. The fresh spellings (id 0) and (num 0) are "other" and "0".
(define-fun named ((t Token)) Bool
  (or (= t (id 1)) (= t (id 2)) (= t (num 1)) (= t (num 2))
      (= t (sym 1)) (= t (sym 2))))
(assert (forall ((t Token)) (=> (mentioned t) (named t))))
(define-fun representative ((t Token)) Bool
  (or (named t) (= t (id 0)) (= t (num 0))))
; Sanity check: a literal can intersect a required class without covering it.
(push)
(define-fun empty () (Array Token Bool) ((as const (Array Token Bool)) false))
(assert (= a (first false false (store empty (id 1) true))))
(assert (= b (first true false empty)))
(assert (and conflict (not blocked)))
(check-sat)
(pop)
; Both decision procedures must have a witness among these eight words
; whenever one exists anywhere, including outside the literal vocabulary.
(push)
(assert (xor conflict
  (exists ((t Token)) (and (representative t) (accepts a t) (accepts b t)))))
(check-sat)
(pop)
(push)
(assert (xor (not blocked)
  (exists ((t Token)) (and (representative t) (accepts b t) (not (accepts a t))))))
(check-sat)
(pop)
