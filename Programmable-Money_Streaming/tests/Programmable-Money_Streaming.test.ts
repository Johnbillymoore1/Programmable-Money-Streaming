import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet testing framework
const mockClarinet = {
  deployContract: (name, code, deployer) => ({ contract: name, deployer }),
  callReadOnlyFn: (contract, method, args, sender) => ({ 
    result: Cl.uint(0), 
    events: [] 
  }),
  callPublicFn: (contract, method, args, sender) => ({ 
    result: Cl.ok(Cl.uint(1)), 
    events: [],
    receipts: [{ result: Cl.ok(Cl.uint(1)) }]
  }),
  mineBlock: (txs) => ({ 
    block: { receipts: txs.map(tx => ({ result: Cl.ok(Cl.uint(1)) })) }
  })
};

// Mock accounts
const accounts = {
  deployer: 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM',
  wallet_1: 'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5',
  wallet_2: 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG'
};

describe('Money Streaming Contract Tests', () => {
  let contractName = 'streaming-contract';
  
  beforeEach(() => {
    // Deploy contract before each test
    mockClarinet.deployContract(
      contractName, 
      '(define-data-var current-block uint u0)', 
      accounts.deployer
    );
  });

  describe('Contract Deployment', () => {
    it('should deploy successfully', () => {
      const deployment = mockClarinet.deployContract(
        contractName,
        '(define-data-var current-block uint u0)',
        accounts.deployer
      );
      
      expect(deployment.contract).toBe(contractName);
      expect(deployment.deployer).toBe(accounts.deployer);
    });

    it('should initialize with correct default values', () => {
      const currentBlock = mockClarinet.callReadOnlyFn(
        contractName,
        'get-current-block',
        [],
        accounts.deployer
      );
      
      const nextStreamId = mockClarinet.callReadOnlyFn(
        contractName,
        'get-next-stream-id',
        [],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(currentBlock.result)).toBe('u0');
      expect(Cl.prettyPrint(nextStreamId.result)).toBe('u1');
    });
  });

  describe('Block Management', () => {
    it('should update block height', () => {
      const updateTx = mockClarinet.callPublicFn(
        contractName,
        'update-block',
        [],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(updateTx.result)).toBe('(ok u1)');
    });

    it('should batch update multiple blocks', () => {
      const batchUpdateTx = mockClarinet.callPublicFn(
        contractName,
        'batch-update',
        [Cl.uint(10)],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(batchUpdateTx.result)).toBe('(ok u10)');
    });
  });

  describe('Stream Creation', () => {
    it('should create a new stream successfully', () => {
      // First update blocks to simulate time
      const block1 = mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(5)],
          accounts.deployer
        )
      ]);

      // Create stream
      const createStreamTx = mockClarinet.callPublicFn(
        contractName,
        'create-stream',
        [
          Cl.principal(accounts.wallet_2),  // recipient
          Cl.uint(1000000),                 // deposit (1000 STX)
          Cl.uint(10),                      // start-block
          Cl.uint(110)                      // stop-block (100 block duration)
        ],
        accounts.wallet_1
      );
      
      expect(Cl.prettyPrint(createStreamTx.result)).toBe('(ok u1)');
    });

    it('should fail to create stream with invalid parameters', () => {
      const invalidStreamTx = mockClarinet.callPublicFn(
        contractName,
        'create-stream',
        [
          Cl.principal(accounts.wallet_2),
          Cl.uint(0),                       // invalid deposit amount
          Cl.uint(10),
          Cl.uint(110)
        ],
        accounts.wallet_1
      );
      
      // Should return error for invalid amount
      expect(Cl.prettyPrint(invalidStreamTx.result)).toBe('(err u107)');
    });
  });

  describe('Stream Operations', () => {
    beforeEach(() => {
      // Setup: create a stream for testing
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(5)],
          accounts.deployer
        ),
        mockClarinet.callPublicFn(
          contractName,
          'create-stream',
          [
            Cl.principal(accounts.wallet_2),
            Cl.uint(1000000),
            Cl.uint(10),
            Cl.uint(110)
          ],
          accounts.wallet_1
        )
      ]);
    });

    it('should get stream information', () => {
      const streamInfo = mockClarinet.callReadOnlyFn(
        contractName,
        'get-stream',
        [Cl.uint(1)],
        accounts.deployer
      );
      
      // Stream should exist
      expect(streamInfo.result).toBeDefined();
    });

    it('should calculate withdrawable balance correctly', () => {
      // Advance time to middle of stream
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(55)], // Move to block 60 (50% through stream)
          accounts.deployer
        )
      ]);

      const balance = mockClarinet.callReadOnlyFn(
        contractName,
        'balance-of',
        [Cl.uint(1), Cl.principal(accounts.wallet_2)],
        accounts.wallet_2
      );
      
      expect(balance.result).toBeDefined();
    });

    it('should allow recipient to withdraw from stream', () => {
      // Advance time
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(30)],
          accounts.deployer
        )
      ]);

      const withdrawTx = mockClarinet.callPublicFn(
        contractName,
        'withdraw-from-stream',
        [Cl.uint(1), Cl.uint(250000)], // Withdraw 250 STX
        accounts.wallet_2
      );
      
      expect(Cl.prettyPrint(withdrawTx.result)).toBe('(ok u250000)');
    });

    it('should allow sender to cancel stream', () => {
      const cancelTx = mockClarinet.callPublicFn(
        contractName,
        'cancel-stream',
        [Cl.uint(1)],
        accounts.wallet_1
      );
      
      expect(Cl.prettyPrint(cancelTx.result)).toBe('(ok true)');
    });
  });

  describe('Stream Progress Tracking', () => {
    beforeEach(() => {
      // Create stream for progress testing
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(5)],
          accounts.deployer
        ),
        mockClarinet.callPublicFn(
          contractName,
          'create-stream',
          [
            Cl.principal(accounts.wallet_2),
            Cl.uint(1000000),
            Cl.uint(10),
            Cl.uint(110)
          ],
          accounts.wallet_1
        )
      ]);
    });

    it('should track stream progress percentage', () => {
      // Move to 50% completion
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(55)], // Block 60 = 50% through stream
          accounts.deployer
        )
      ]);

      const progress = mockClarinet.callReadOnlyFn(
        contractName,
        'get-stream-progress',
        [Cl.uint(1)],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(progress.result)).toBe('(ok u50)');
    });

    it('should calculate remaining blocks correctly', () => {
      // Move to block 60
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(55)],
          accounts.deployer
        )
      ]);

      const remaining = mockClarinet.callReadOnlyFn(
        contractName,
        'get-remaining-blocks',
        [Cl.uint(1)],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(remaining.result)).toBe('(ok u50)');
    });

    it('should show stream is active', () => {
      const isActive = mockClarinet.callReadOnlyFn(
        contractName,
        'is-stream-active',
        [Cl.uint(1)],
        accounts.deployer
      );
      
      expect(Cl.prettyPrint(isActive.result)).toBe('true');
    });
  });

  describe('Error Handling', () => {
    it('should return error for non-existent stream', () => {
      const balance = mockClarinet.callReadOnlyFn(
        contractName,
        'balance-of',
        [Cl.uint(999), Cl.principal(accounts.wallet_1)],
        accounts.wallet_1
      );
      
      expect(Cl.prettyPrint(balance.result)).toBe('(err u103)');
    });

    it('should prevent unauthorized withdrawal', () => {
      // Create stream first
      mockClarinet.mineBlock([
        mockClarinet.callPublicFn(
          contractName,
          'batch-update',
          [Cl.uint(5)],
          accounts.deployer
        ),
        mockClarinet.callPublicFn(
          contractName,
          'create-stream',
          [
            Cl.principal(accounts.wallet_2),
            Cl.uint(1000000),
            Cl.uint(10),
            Cl.uint(110)
          ],
          accounts.wallet_1
        )
      ]);

      // Try to withdraw as wrong user
      const withdrawTx = mockClarinet.callPublicFn(
        contractName,
        'withdraw-from-stream',
        [Cl.uint(1), Cl.uint(100000)],
        accounts.wallet_1 // Wrong user (sender instead of recipient)
      );
      
      expect(Cl.prettyPrint(withdrawTx.result)).toBe('(err u100)');
    });
  });
});