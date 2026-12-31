import { parseXlmToStroops, getNativeAvailableStroops } from './escrowMath';

describe('escrowMath monetary parsing (integer stroops)', () => {
  test('parseXlmToStroops parses decimal XLM exactly', () => {
    expect(parseXlmToStroops('1')).toBe(BigInt('10000000'));
    expect(parseXlmToStroops('0.0000001')).toBe(BigInt('1'));
    expect(parseXlmToStroops('2.5')).toBe(BigInt('25000000'));
    expect(parseXlmToStroops('123.4567890')).toBe(BigInt('1234567890'));
  });

  test('parseXlmToStroops rejects invalid/unsafe values', () => {
    expect(parseXlmToStroops('-1')).toBeNull();
    expect(parseXlmToStroops('1.00000001')).toBeNull();
    expect(parseXlmToStroops('abc')).toBeNull();
    expect(parseXlmToStroops('1e3')).toBeNull();
    expect(parseXlmToStroops('')).toBeNull();
  });

  test('getNativeAvailableStroops considers reserve, liabilities, and fee buffer', () => {
    const account = {
      subentry_count: 2,
      num_sponsoring: 0,
      num_sponsored: 0,
      balances: [
        { asset_type: 'native', balance: '10.0000000', selling_liabilities: '1.0000000', buying_liabilities: '0.0000000' }
      ]
    };
    // balance 10 - selling liabilities 1 - min reserve (2+2)*0.5=2 XLM - fee buffer 0.1 XLM = 6.9 XLM
    expect(getNativeAvailableStroops(account)).toBe(BigInt('69000000'));
  });

  test('getNativeAvailableStroops returns 0 when insufficient spendable balance', () => {
    const account = {
      subentry_count: 0,
      num_sponsoring: 0,
      num_sponsored: 0,
      balances: [
        { asset_type: 'native', balance: '1.0000000', selling_liabilities: '0.0000000', buying_liabilities: '0.0000000' }
      ]
    };
    // 1 - 0 - reserve 1.0 - fee 0.1 = -0.1 => 0
    expect(getNativeAvailableStroops(account)).toBe(BigInt('0'));
  });

  test('getNativeAvailableStroops returns null for malformed account', () => {
    expect(getNativeAvailableStroops(null)).toBeNull();
    expect(getNativeAvailableStroops({ balances: [] })).toBeNull();
  });
});
