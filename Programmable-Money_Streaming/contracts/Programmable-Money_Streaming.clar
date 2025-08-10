;; Programmable Money Streaming Contract
;; Allows continuous streaming of STX tokens over specified time periods

;; Constants
(define-constant CONTRACT-OWNER tx-sender)
(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-INVALID-STREAM (err u101))
(define-constant ERR-STREAM-ALREADY-EXISTS (err u102))
(define-constant ERR-STREAM-NOT-FOUND (err u103))
(define-constant ERR-INSUFFICIENT-BALANCE (err u104))
(define-constant ERR-STREAM-ENDED (err u105))
(define-constant ERR-STREAM-NOT-STARTED (err u106))
(define-constant ERR-INVALID-AMOUNT (err u107))

;; Data Variables
(define-data-var next-stream-id uint u1)
(define-data-var current-block uint u0)

;; Data Maps
(define-map streams
  { stream-id: uint }
  {
    sender: principal,
    recipient: principal,
    deposit: uint,
    start-block: uint,
    stop-block: uint,
    rate-per-block: uint,
    remaining-balance: uint,
    recipient-balance: uint,
    is-active: bool
  }
)

(define-map user-stream-count
  { user: principal }
  { count: uint }
)

;; Private Functions
(define-private (get-stream-info (stream-id uint))
  (map-get? streams { stream-id: stream-id })
)

(define-private (calculate-withdrawable-amount (stream-info (tuple (sender principal) (recipient principal) (deposit uint) (start-block uint) (stop-block uint) (rate-per-block uint) (remaining-balance uint) (recipient-balance uint) (is-active bool))))
  (let (
    (current-block-height (var-get current-block))
    (start (get start-block stream-info))
    (stop (get stop-block stream-info))
    (rate (get rate-per-block stream-info))
    (recipient-bal (get recipient-balance stream-info))
  )
    (if (< current-block-height start)
      u0
      (if (> current-block-height stop)
        (- (get deposit stream-info) recipient-bal)
        (- (* (- current-block-height start) rate) recipient-bal)
      )
    )
  )
)

;; Public Functions

;; Update current block (should be called regularly to track time)
(define-public (update-block)
  (begin
    (var-set current-block (+ (var-get current-block) u1))
    (ok (var-get current-block))
  )
)

;; Create a new money stream
(define-public (create-stream (recipient principal) (deposit uint) (start-block uint) (stop-block uint))
  (let (
    (stream-id (var-get next-stream-id))
    (current-block-height (var-get current-block))
    (duration (- stop-block start-block))
    (rate-per-block (/ deposit duration))
  )
    (asserts! (> deposit u0) ERR-INVALID-AMOUNT)
    (asserts! (> stop-block start-block) ERR-INVALID-STREAM)
    (asserts! (> start-block current-block-height) ERR-INVALID-STREAM)
    (asserts! (is-none (get-stream-info stream-id)) ERR-STREAM-ALREADY-EXISTS)
    (asserts! (>= (stx-get-balance tx-sender) deposit) ERR-INSUFFICIENT-BALANCE)
    (asserts! (> duration u0) ERR-INVALID-STREAM)
    
    ;; Transfer deposit to contract
    (try! (stx-transfer? deposit tx-sender (as-contract tx-sender)))
    
    ;; Create stream record
    (map-set streams
      { stream-id: stream-id }
      {
        sender: tx-sender,
        recipient: recipient,
        deposit: deposit,
        start-block: start-block,
        stop-block: stop-block,
        rate-per-block: rate-per-block,
        remaining-balance: deposit,
        recipient-balance: u0,
        is-active: true
      }
    )
    
    ;; Update user stream count
    (map-set user-stream-count
      { user: tx-sender }
      { count: (+ (default-to u0 (get count (map-get? user-stream-count { user: tx-sender }))) u1) }
    )
    
    ;; Increment next stream ID
    (var-set next-stream-id (+ stream-id u1))
    
    (ok stream-id)
  )
)

;; Withdraw available streamed funds
(define-public (withdraw-from-stream (stream-id uint) (amount uint))
  (let (
    (stream-info (unwrap! (get-stream-info stream-id) ERR-STREAM-NOT-FOUND))
    (withdrawable (calculate-withdrawable-amount stream-info))
    (current-block-height (var-get current-block))
  )
    (asserts! (is-eq tx-sender (get recipient stream-info)) ERR-NOT-AUTHORIZED)
    (asserts! (get is-active stream-info) ERR-STREAM-ENDED)
    (asserts! (>= current-block-height (get start-block stream-info)) ERR-STREAM-NOT-STARTED)
    (asserts! (>= withdrawable amount) ERR-INSUFFICIENT-BALANCE)
    (asserts! (> amount u0) ERR-INVALID-AMOUNT)
    
    ;; Transfer amount to recipient
    (try! (as-contract (stx-transfer? amount tx-sender (get recipient stream-info))))
    
    ;; Update stream balances
    (map-set streams
      { stream-id: stream-id }
      (merge stream-info {
        remaining-balance: (- (get remaining-balance stream-info) amount),
        recipient-balance: (+ (get recipient-balance stream-info) amount)
      })
    )
    
    (ok amount)
  )
)

;; Cancel stream and return remaining funds to sender
(define-public (cancel-stream (stream-id uint))
  (let (
    (stream-info (unwrap! (get-stream-info stream-id) ERR-STREAM-NOT-FOUND))
    (withdrawable (calculate-withdrawable-amount stream-info))
    (remaining-for-sender (- (get remaining-balance stream-info) withdrawable))
  )
    (asserts! (is-eq tx-sender (get sender stream-info)) ERR-NOT-AUTHORIZED)
    (asserts! (get is-active stream-info) ERR-STREAM-ENDED)
    
    ;; Send withdrawable amount to recipient if any
    (if (> withdrawable u0)
      (try! (as-contract (stx-transfer? withdrawable tx-sender (get recipient stream-info))))
      true
    )
    
    ;; Return remaining balance to sender
    (if (> remaining-for-sender u0)
      (try! (as-contract (stx-transfer? remaining-for-sender tx-sender (get sender stream-info))))
      true
    )
    
    ;; Mark stream as inactive
    (map-set streams
      { stream-id: stream-id }
      (merge stream-info {
        remaining-balance: u0,
        recipient-balance: (+ (get recipient-balance stream-info) withdrawable),
        is-active: false
      })
    )
    
    (ok true)
  )
)

;; Batch update multiple streams (helper function)
(define-public (batch-update (blocks-to-advance uint))
  (begin
    (var-set current-block (+ (var-get current-block) blocks-to-advance))
    (ok (var-get current-block))
  )
)

;; Read-only functions

;; Get stream details
(define-read-only (get-stream (stream-id uint))
  (map-get? streams { stream-id: stream-id })
)

;; Get withdrawable balance for a stream
(define-read-only (balance-of (stream-id uint) (who principal))
  (let (
    (stream-info (unwrap! (get-stream-info stream-id) ERR-STREAM-NOT-FOUND))
  )
    (if (is-eq who (get recipient stream-info))
      (ok (calculate-withdrawable-amount stream-info))
      (if (is-eq who (get sender stream-info))
        (ok (- (get remaining-balance stream-info) (calculate-withdrawable-amount stream-info)))
        ERR-NOT-AUTHORIZED
      )
    )
  )
)

;; Get total number of streams created
(define-read-only (get-next-stream-id)
  (var-get next-stream-id)
)

;; Get user's stream count
(define-read-only (get-user-stream-count (user principal))
  (default-to u0 (get count (map-get? user-stream-count { user: user })))
)

;; Check if stream exists and is active
(define-read-only (is-stream-active (stream-id uint))
  (match (get-stream-info stream-id)
    stream-info (get is-active stream-info)
    false
  )
)

;; Get current block height
(define-read-only (get-current-block)
  (var-get current-block)
)

;; Get stream progress (percentage completed)
(define-read-only (get-stream-progress (stream-id uint))
  (let (
    (stream-info (unwrap! (get-stream-info stream-id) ERR-STREAM-NOT-FOUND))
    (current-block-height (var-get current-block))
    (start (get start-block stream-info))
    (stop (get stop-block stream-info))
    (total-duration (- stop start))
  )
    (if (< current-block-height start)
      (ok u0)
      (if (> current-block-height stop)
        (ok u100)
        (ok (/ (* (- current-block-height start) u100) total-duration))
      )
    )
  )
)

;; Get remaining blocks until stream completion
(define-read-only (get-remaining-blocks (stream-id uint))
  (let (
    (stream-info (unwrap! (get-stream-info stream-id) ERR-STREAM-NOT-FOUND))
    (current-block-height (var-get current-block))
    (stop (get stop-block stream-info))
  )
    (if (>= current-block-height stop)
      (ok u0)
      (ok (- stop current-block-height))
    )
  )
)