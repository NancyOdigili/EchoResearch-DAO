;; File: contracts/PaymentEscrow.clar
;; Name: PaymentEscrow
;; Description: Core escrow contract for premium research access payments.
;; Handles RES token transfer, fee splitting, access NFT minting, and treasury deposit.

(define-constant ERR-NOT-AUTHORIZED u200)
(define-constant ERR-INSUFFICIENT-PAYMENT u201)
(define-constant ERR-INVALID-ANALYSIS u202)
(define-constant ERR-NOT-PREMIUM u203)
(define-constant ERR-ACCESS-ALREADY-GRANTED u204)
(define-constant ERR-TRANSFER-FAILED u205)
(define-constant ERR-TREASURY-NOT-SET u206)
(define-constant ERR-PLATFORM-FEE-TOO-HIGH u207)
(define-constant ERR-ZERO-VALUE u208)
(define-constant ERR-INVALID-ACCESS-ID u209)
(define-constant ERR-REFUND-FAILED u210)

(define-constant PLATFORM-FEE-BASIS-POINTS u10000)
(define-constant MAX-PLATFORM-FEE u2000)
(define-constant MIN-PLATFORM-FEE u100)

(define-data-var platform-fee-rate uint u500)
(define-data-var treasury-principal principal 'SP000000000000000000002Q6VF78)
(define-data-var access-nft-contract principal tx-sender)
(define-data-var res-token-contract principal tx-sender)
(define-data-var next-access-id uint u1)

(define-map user-access
  { user: principal, analysis-id: uint }
  { access-id: uint, paid-at: uint, amount: uint }
)

(define-map access-metadata
  uint
  { analysis-id: uint, user: principal, amount: uint, timestamp: uint, refunded: bool }
)

(define-trait res-token-trait
  ((transfer (uint principal principal (optional (buff 34))) (response bool uint))
   (get-balance (principal) (response uint uint)))
)

(define-trait analysis-nft-trait
  ((mint (uint principal) (response bool uint))
   (get-owner (uint) (response (optional principal) uint))
   (get-metadata (uint) (response (optional { ipfs-hash: (string-ascii 256), researcher: principal, premium: bool }) uint)))
)

(define-read-only (get-platform-fee-rate)
  (var-get platform-fee-rate)
)

(define-read-only (get-treasury-principal)
  (var-get treasury-principal)
)

(define-read-only (get-access-nft-contract)
  (var-get access-nft-contract)
)

(define-read-only (get-res-token-contract)
  (var-get res-token-contract)
)

(define-read-only (has-access (user principal) (analysis-id uint))
  (is-some (map-get? user-access { user: user, analysis-id: analysis-id }))
)

(define-read-only (get-access-details (user principal) (analysis-id uint))
  (map-get? user-access { user: user, analysis-id: analysis-id })
)

(define-read-only (get-access-metadata (access-id uint))
  (map-get? access-metadata access-id)
)

(define-private (validate-platform-fee (rate uint))
  (and (>= rate MIN-PLATFORM-FEE) (<= rate MAX-PLATFORM-FEE))
)

(define-private (calculate-fees (amount uint))
  (let (
      (fee-rate (var-get platform-fee-rate))
      (platform-fee (/ (* amount fee-rate) PLATFORM-FEE-BASIS-POINTS))
      (net-amount (- amount platform-fee))
    )
    { platform-fee: platform-fee, net-amount: net-amount }
  )
)

(define-public (set-platform-fee-rate (new-rate uint))
  (begin
    (asserts! (is-eq tx-sender (var-get treasury-principal)) (err ERR-NOT-AUTHORIZED))
    (asserts! (validate-platform-fee new-rate) (err ERR-PLATFORM-FEE-TOO-HIGH))
    (var-set platform-fee-rate new-rate)
    (ok true)
  )
)

(define-public (set-treasury-principal (new-treasury principal))
  (begin
    (asserts! (is-eq tx-sender (var-get treasury-principal)) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (is-eq new-treasury tx-sender)) (err ERR-NOT-AUTHORIZED))
    (var-set treasury-principal new-treasury)
    (ok true)
  )
)

(define-public (set-access-nft-contract (nft-contract principal))
  (begin
    (asserts! (is-eq tx-sender (var-get treasury-principal)) (err ERR-NOT-AUTHORIZED))
    (var-set access-nft-contract nft-contract)
    (ok true)
  )
)

(define-public (set-res-token-contract (token-contract principal))
  (begin
    (asserts! (is-eq tx-sender (var-get treasury-principal)) (err ERR-NOT-AUTHORIZED))
    (var-set res-token-contract token-contract)
    (ok true)
  )
)

(define-public (pay-for-access (analysis-id uint) (amount uint))
  (let (
      (user tx-sender)
      (access-key { user: user, analysis-id: analysis-id })
      (existing-access (map-get? user-access access-key))
      (nft-contract (var-get access-nft-contract))
      (token-contract (var-get res-token-contract))
      (treasury (var-get treasury-principal))
      (metadata-result (contract-call? nft-contract get-metadata analysis-id))
      (metadata (unwrap! metadata-result (err ERR-INVALID-ANALYSIS)))
      (premium (get premium metadata))
    )
    (asserts! (> amount u0) (err ERR-ZERO-VALUE))
    (asserts! premium (err ERR-NOT-PREMIUM))
    (asserts! (is-none existing-access) (err ERR-ACCESS-ALREADY-GRANTED))
    (asserts! (not (is-eq treasury 'SP000000000000000000002Q6VF78)) (err ERR-TREASURY-NOT-SET))
    (let (
        (fees (calculate-fees amount))
        (platform-fee (get platform-fee fees))
        (net-amount (get net-amount fees))
        (transfer-platform (try! (contract-call? token-contract transfer platform-fee user (as-contract tx-sender) none)))
        (transfer-treasury (try! (contract-call? token-contract transfer net-amount user treasury none)))
        (access-id (var-get next-access-id))
        (mint-result (try! (contract-call? nft-contract mint analysis-id user)))
      )
      (map-set user-access access-key { access-id: access-id, paid-at: block-height, amount: amount })
      (map-set access-metadata access-id
        { analysis-id: analysis-id, user: user, amount: amount, timestamp: block-height, refunded: false }
      )
      (var-set next-access-id (+ access-id u1))
      (print { event: "access-granted", access-id: access-id, user: user, analysis-id: analysis-id, amount: amount })
      (ok access-id)
    )
  )
)

(define-public (refund-access (access-id uint))
  (let (
      (metadata (unwrap! (map-get? access-metadata access-id) (err ERR-INVALID-ACCESS-ID)))
      (user (get user metadata))
      (amount (get amount metadata))
      (refunded (get refunded metadata))
      (token-contract (var-get res-token-contract))
    )
    (asserts! (is-eq tx-sender user) (err ERR-NOT-AUTHORIZED))
    (asserts! (not refunded) (err ERR-ACCESS-ALREADY-GRANTED))
    (asserts! (> amount u0) (err ERR-ZERO-VALUE))
    (let (
        (refund-result (try! (as-contract (contract-call? token-contract transfer amount tx-sender user none))))
      )
      (map-set access-metadata access-id (merge metadata { refunded: true }))
      (print { event: "access-refunded", access-id: access-id, user: user, amount: amount })
      (ok true)
    )
  )
)

(define-public (emergency-withdraw (amount uint) (recipient principal))
  (let (
      (token-contract (var-get res-token-contract))
      (balance (try! (contract-call? token-contract get-balance (as-contract tx-sender))))
    )
    (asserts! (is-eq tx-sender (var-get treasury-principal)) (err ERR-NOT-AUTHORIZED))
    (asserts! (<= amount balance) (err ERR-INSUFFICIENT-PAYMENT))
    (as-contract (contract-call? token-contract transfer amount tx-sender recipient none))
  )
)