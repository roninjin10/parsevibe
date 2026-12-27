; A nested layout contributes its leaf widths in wire order. The same cursor
; and budget pass into and out of each child. A refusal records the starting
; offset of the first field that did not fit.
(declare-datatype State ((fits (cursor Int)) (overflow (offset Int))))
(define-fun step ((s State) (width Int) (budget Int)) State
  (ite ((_ is overflow) s) s
    (ite (<= width (- budget (cursor s)))
      (fits (+ (cursor s) width))
      (overflow (cursor s)))))

; Induct over the flattened list. total is the sum of widths so far, even
; after a failed write. Success is equivalent to fitting the entire prefix.
(define-fun invariant ((s State) (total Int) (budget Int)) Bool
  (ite (<= total budget)
    (= s (fits total))
    (and ((_ is overflow) s) (<= 0 (offset s)) (<= (offset s) budget))))

(declare-const b Int)
(declare-const n Int)
(declare-const w Int)
(declare-const s State)
(assert (>= b 0))

; Empty layout.
(push)
(assert (not (invariant (fits 0) 0 b)))
(check-sat)
(pop)

; Every nonnegative width preserves the invariant. Also require the exact
; offset on the first overflow, and stability after any earlier overflow.
(assert (and (>= n 0) (>= w 0) (invariant s n b)))
(push)
(assert (not (and
  (invariant (step s w b) (+ n w) b)
  (=> (and (<= n b) (> (+ n w) b)) (= (step s w b) (overflow n)))
  (=> (> n b) (= (step s w b) s)))))
(check-sat)
(pop)
