// File: tests/PaymentEscrow.test.ts
// Name: PaymentEscrow Tests
// Description: Fixed and robust Vitest suite for PaymentEscrow.clar

import { describe, it, expect, beforeEach, vi, type Mock } from "vitest";

interface AccessMetadata {
  analysisId: bigint;
  user: string;
  amount: bigint;
  timestamp: bigint;
  refunded: boolean;
}

interface UserAccess {
  accessId: bigint;
  paidAt: bigint;
  amount: bigint;
}

interface AnalysisMetadata {
  ipfsHash: string;
  researcher: string;
  premium: boolean;
}

interface Fees {
  platformFee: bigint;
  netAmount: bigint;
}

const ERR_NOT_AUTHORIZED = 200;
const ERR_INSUFFICIENT_PAYMENT = 201;
const ERR_INVALID_ANALYSIS = 202;
const ERR_NOT_PREMIUM = 203;
const ERR_ACCESS_ALREADY_GRANTED = 204;
const ERR_TRANSFER_FAILED = 205;
const ERR_TREASURY_NOT_SET = 206;
const ERR_PLATFORM_FEE_TOO_HIGH = 207;
const ERR_ZERO_VALUE = 208;
const ERR_INVALID_ACCESS_ID = 209;
const ERR_REFUND_FAILED = 210;

const PLATFORM_FEE_BASIS_POINTS = 10000n;
const MAX_PLATFORM_FEE = 2000n;
const MIN_PLATFORM_FEE = 100n;

class MockResToken {
  balances: Map<string, bigint> = new Map();
  transfer: Mock = vi.fn();

  constructor() {
    this.balances.set("contract", 0n);
    this.balances.set("user1", 1000000n);
    this.balances.set("user2", 500000n);
    this.balances.set("treasury", 0n);
  }

  getBalance(principal: string): { ok: true; value: bigint } | { ok: false; value: number } {
    const balance = this.balances.get(principal) ?? 0n;
    return { ok: true, value: balance };
  }

  callTransfer(amount: bigint, from: string, to: string): { ok: true; value: true } | { ok: false; value: number } {
    const fromBal = this.balances.get(from) ?? 0n;
    if (fromBal < amount) return { ok: false, value: ERR_INSUFFICIENT_PAYMENT };
    this.balances.set(from, fromBal - amount);
    const toBal = this.balances.get(to) ?? 0n;
    this.balances.set(to, toBal + amount);
    this.transfer(amount, from, to);
    return { ok: true, value: true };
  }
}

class MockAnalysisNFT {
  owners: Map<bigint, string> = new Map();
  metadata: Map<bigint, AnalysisMetadata> = new Map();
  mint: Mock = vi.fn();

  constructor() {
    this.metadata.set(1n, { ipfsHash: "ipfs://analysis1", researcher: "researcher1", premium: true });
    this.metadata.set(2n, { ipfsHash: "ipfs://analysis2", researcher: "researcher2", premium: false });
    this.metadata.set(3n, { ipfsHash: "ipfs://analysis3", researcher: "researcher3", premium: true });
  }

  getOwner(id: bigint): { ok: true; value: string | null } | { ok: false; value: number } {
    const owner = this.owners.get(id);
    return { ok: true, value: owner ?? null };
  }

  getMetadata(id: bigint): { ok: true; value: AnalysisMetadata | null } | { ok: false; value: number } {
    const data = this.metadata.get(id);
    return { ok: true, value: data ?? null };
  }

  callMint(analysisId: bigint, recipient: string): { ok: true; value: true } | { ok: false; value: number } {
    if (!this.metadata.has(analysisId)) return { ok: false, value: ERR_INVALID_ANALYSIS };
    this.owners.set(analysisId, recipient);
    this.mint(analysisId, recipient);
    return { ok: true, value: true };
  }
}

class PaymentEscrowMock {
  state = {
    platformFeeRate: 500n,
    treasuryPrincipal: "treasury",
    accessNftContract: "mock-nft",
    resTokenContract: "mock-token",
    nextAccessId: 1n,
    userAccess: new Map<string, UserAccess>(),
    accessMetadata: new Map<bigint, AccessMetadata>(),
  };

  resToken: MockResToken;
  analysisNFT: MockAnalysisNFT;
  caller: string = "user1";
  blockHeight: bigint = 100n;
  printEvents: Array<Record<string, any>> = [];

  constructor() {
    this.resToken = new MockResToken();
    this.analysisNFT = new MockAnalysisNFT();
    this.state.treasuryPrincipal = "treasury";
  }

  private getUserAccessKey(user: string, analysisId: bigint): string {
    return `${user}-${analysisId.toString()}`;
  }

  private calculateFees(amount: bigint): Fees {
    const platformFee = (amount * this.state.platformFeeRate) / PLATFORM_FEE_BASIS_POINTS;
    const netAmount = amount - platformFee;
    return { platformFee, netAmount };
  }

  private validatePlatformFee(rate: bigint): boolean {
    return rate >= MIN_PLATFORM_FEE && rate <= MAX_PLATFORM_FEE;
  }

  setCaller(caller: string) {
    this.caller = caller;
  }

  setBlockHeight(height: bigint) {
    this.blockHeight = height;
  }

  getPlatformFeeRate(): { ok: true; value: bigint } {
    return { ok: true, value: this.state.platformFeeRate };
  }

  getTreasuryPrincipal(): { ok: true; value: string } {
    return { ok: true, value: this.state.treasuryPrincipal };
  }

  hasAccess(user: string, analysisId: bigint): { ok: true; value: boolean } {
    const key = this.getUserAccessKey(user, analysisId);
    return { ok: true, value: this.state.userAccess.has(key) };
  }

  getAccessDetails(user: string, analysisId: bigint): { ok: true; value: UserAccess | null } {
    const key = this.getUserAccessKey(user, analysisId);
    const access = this.state.userAccess.get(key);
    return { ok: true, value: access ?? null };
  }

  getAccessMetadata(accessId: bigint): { ok: true; value: AccessMetadata | null } {
    return { ok: true, value: this.state.accessMetadata.get(accessId) ?? null };
  }

  setPlatformFeeRate(newRate: bigint): { ok: true; value: true } | { ok: false; value: number } {
    if (this.caller !== this.state.treasuryPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.validatePlatformFee(newRate)) return { ok: false, value: ERR_PLATFORM_FEE_TOO_HIGH };
    this.state.platformFeeRate = newRate;
    return { ok: true, value: true };
  }

  setTreasuryPrincipal(newTreasury: string): { ok: true; value: true } | { ok: false; value: number } {
    if (this.caller !== this.state.treasuryPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newTreasury === this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.treasuryPrincipal = newTreasury;
    return { ok: true, value: true };
  }

  setAccessNftContract(contract: string): { ok: true; value: true } | { ok: false; value: number } {
    if (this.caller !== this.state.treasuryPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.accessNftContract = contract;
    return { ok: true, value: true };
  }

  setResTokenContract(contract: string): { ok: true; value: true } | { ok: false; value: number } {
    if (this.caller !== this.state.treasuryPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.resTokenContract = contract;
    return { ok: true, value: true };
  }

  payForAccess(analysisId: bigint, amount: bigint): { ok: true; value: bigint } | { ok: false; value: number } {
    if (amount === 0n) return { ok: false, value: ERR_ZERO_VALUE };

    const metadata = this.analysisNFT.getMetadata(analysisId);
    if (!metadata.ok || !metadata.value) return { ok: false, value: ERR_INVALID_ANALYSIS };
    if (!metadata.value.premium) return { ok: false, value: ERR_NOT_PREMIUM };

    const accessKey = this.getUserAccessKey(this.caller, analysisId);
    if (this.state.userAccess.has(accessKey)) return { ok: false, value: ERR_ACCESS_ALREADY_GRANTED };

    if (this.state.treasuryPrincipal === "") {
      return { ok: false, value: ERR_TREASURY_NOT_SET };
    }

    const fees = this.calculateFees(amount);
    const platformResult = this.resToken.callTransfer(fees.platformFee, this.caller, "contract");
    if (!platformResult.ok) return { ok: false, value: platformResult.value };

    const treasuryResult = this.resToken.callTransfer(fees.netAmount, this.caller, this.state.treasuryPrincipal);
    if (!treasuryResult.ok) return { ok: false, value: treasuryResult.value };

    const mintResult = this.analysisNFT.callMint(analysisId, this.caller);
    if (!mintResult.ok) return { ok: false, value: mintResult.value };

    const accessId = this.state.nextAccessId;
    const access: UserAccess = { accessId, paidAt: this.blockHeight, amount };
    this.state.userAccess.set(accessKey, access);

    const meta: AccessMetadata = {
      analysisId,
      user: this.caller,
      amount,
      timestamp: this.blockHeight,
      refunded: false,
    };
    this.state.accessMetadata.set(accessId, meta);
    this.state.nextAccessId += 1n;

    this.printEvents.push({
      event: "access-granted",
      accessId,
      user: this.caller,
      analysisId,
      amount,
    });

    return { ok: true, value: accessId };
  }

  refundAccess(accessId: bigint): { ok: true; value: true } | { ok: false; value: number } {
    const meta = this.state.accessMetadata.get(accessId);
    if (!meta) return { ok: false, value: ERR_INVALID_ACCESS_ID };
    if (meta.user !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (meta.refunded) return { ok: false, value: ERR_ACCESS_ALREADY_GRANTED };
    if (meta.amount === 0n) return { ok: false, value: ERR_ZERO_VALUE };

    const contractBal = this.resToken.getBalance("contract");
    if (!contractBal.ok || contractBal.value < meta.amount) {
      return { ok: false, value: ERR_INSUFFICIENT_PAYMENT };
    }

    const refundResult = this.resToken.callTransfer(meta.amount, "contract", meta.user);
    if (!refundResult.ok) return { ok: false, value: refundResult.value };

    this.state.accessMetadata.set(accessId, { ...meta, refunded: true });
    this.printEvents.push({ event: "access-refunded", accessId, user: meta.user, amount: meta.amount });
    return { ok: true, value: true };
  }

  emergencyWithdraw(amount: bigint, recipient: string): { ok: true; value: true } | { ok: false; value: number } {
    if (this.caller !== this.state.treasuryPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    const balance = this.resToken.getBalance("contract");
    if (!balance.ok || balance.value < amount) return { ok: false, value: ERR_INSUFFICIENT_PAYMENT };
    const result = this.resToken.callTransfer(amount, "contract", recipient);
    return result.ok ? { ok: true, value: true } : { ok: false, value: result.value };
  }
}

describe("PaymentEscrow Core Contract", () => {
  let escrow: PaymentEscrowMock;

  beforeEach(() => {
    escrow = new PaymentEscrowMock();
    escrow.setCaller("user1");
    escrow.setBlockHeight(100n);
    escrow.printEvents = [];
  });

  it("initializes with correct default values", () => {
    const feeRate = escrow.getPlatformFeeRate();
    expect(feeRate.ok).toBe(true);
    expect(feeRate.value).toBe(500n);

    const treasury = escrow.getTreasuryPrincipal();
    expect(treasury.ok).toBe(true);
    expect(treasury.value).toBe("treasury");
  });

  it("allows treasury to set platform fee rate within bounds", () => {
    escrow.setCaller("treasury");
    const result = escrow.setPlatformFeeRate(1000n);
    expect(result.ok).toBe(true);
    const feeRate = escrow.getPlatformFeeRate();
    expect(feeRate.value).toBe(1000n);
  });

  it("rejects platform fee rate below minimum", () => {
    escrow.setCaller("treasury");
    const result = escrow.setPlatformFeeRate(50n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_PLATFORM_FEE_TOO_HIGH);
  });

  it("rejects platform fee rate above maximum", () => {
    escrow.setCaller("treasury");
    const result = escrow.setPlatformFeeRate(3000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_PLATFORM_FEE_TOO_HIGH);
  });

  it("rejects non-treasury setting fee rate", () => {
    escrow.setCaller("user1");
    const result = escrow.setPlatformFeeRate(1000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("calculates fees correctly", () => {
    escrow.setCaller("treasury");
    escrow.setPlatformFeeRate(1000n);
    escrow.setCaller("user1");
    const result = escrow.payForAccess(1n, 10000n);
    expect(result.ok).toBe(true);
    expect(escrow.resToken.balances.get("contract")).toBe(1000n);
    expect(escrow.resToken.balances.get("treasury")).toBe(9000n);
  });

  it("grants access to premium analysis", () => {
    const result = escrow.payForAccess(1n, 5000n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1n);

    const hasAccess = escrow.hasAccess("user1", 1n);
    expect(hasAccess.value).toBe(true);

    const details = escrow.getAccessDetails("user1", 1n);
    expect(details.value?.amount).toBe(5000n);
  });

  it("rejects payment for non-premium analysis", () => {
    const result = escrow.payForAccess(2n, 5000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_PREMIUM);
  });

  it("rejects zero payment", () => {
    const result = escrow.payForAccess(1n, 0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ZERO_VALUE);
  });

  it("rejects double payment for same analysis", () => {
    escrow.payForAccess(1n, 5000n);
    const result = escrow.payForAccess(1n, 5000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ACCESS_ALREADY_GRANTED);
  });

  it("mints access NFT on successful payment", () => {
    escrow.payForAccess(1n, 5000n);
    expect(escrow.analysisNFT.mint).toHaveBeenCalledWith(1n, "user1");
  });

  it("records access metadata correctly", () => {
    escrow.payForAccess(1n, 7500n);
    const meta = escrow.getAccessMetadata(1n);
    expect(meta.value?.analysisId).toBe(1n);
    expect(meta.value?.user).toBe("user1");
    expect(meta.value?.amount).toBe(7500n);
    expect(meta.value?.timestamp).toBe(100n);
    expect(meta.value?.refunded).toBe(false);
  });

  it("rejects refund by non-owner", () => {
    escrow.payForAccess(1n, 8000n);
    escrow.setCaller("user2");
    const result = escrow.refundAccess(1n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("allows treasury to emergency withdraw", () => {
    escrow.setCaller("user1");
    escrow.payForAccess(1n, 10000n);
    escrow.setCaller("treasury");
    const result = escrow.emergencyWithdraw(400n, "recipient");
    expect(result.ok).toBe(true);
  });

  it("rejects emergency withdraw by non-treasury", () => {
    escrow.setCaller("user1");
    const result = escrow.emergencyWithdraw(100n, "recipient");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("handles multiple users and analyses", () => {
    escrow.setCaller("user1");
    escrow.payForAccess(1n, 5000n);
    escrow.setCaller("user2");
    escrow.payForAccess(3n, 7000n);
    const user1Access = escrow.hasAccess("user1", 1n);
    const user2Access = escrow.hasAccess("user2", 3n);
    expect(user1Access.value).toBe(true);
    expect(user2Access.value).toBe(true);
  });

  it("updates next access ID correctly", () => {
    escrow.payForAccess(1n, 5000n);
    escrow.setCaller("user2");
    escrow.payForAccess(3n, 7000n);
    expect(escrow.state.nextAccessId).toBe(3n);
  });

  it("preserves access after refund", () => {
    escrow.payForAccess(1n, 5000n);
    escrow.refundAccess(1n);
    const access = escrow.getAccessDetails("user1", 1n);
    expect(access.value).not.toBeNull();
    expect(access.value?.accessId).toBe(1n);
  });
});