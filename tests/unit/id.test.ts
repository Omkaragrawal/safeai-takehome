import { expect, it, vi } from 'vitest';

const T1 = 1796701500123;
const suffixCount = 100000;
const baseId = BigInt(T1) * BigInt(suffixCount);

it('Q1-11 avoids duplicate IDs across clock steps and suffix exhaustion', async (): Promise<void> => {
	const suffix = vi.fn<() => string>((): never => {
		throw new Error('Unexpected suffix draw');
	});
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.doMock('nanoid', (): object => ({
		customAlphabet: (): typeof suffix => suffix,
	}));
	try {
		vi.setSystemTime(T1);
		vi.resetModules();
		const first = await import('tools/id');
		suffix
			.mockReturnValueOnce('00007')
			.mockReturnValueOnce('00007')
			.mockReturnValueOnce('00008')
			.mockReturnValueOnce('00009');
		expect(first.createIds(0)).toEqual([]);
		expect(suffix).not.toHaveBeenCalled();
		expect(first.createId()).toBe(baseId + BigInt(7));
		expect(first.createIds(2).sort()).toEqual([
			baseId + BigInt(8),
			baseId + BigInt(9),
		]);

		vi.resetModules();
		const stepping = await import('tools/id');
		suffix
			.mockReturnValueOnce('00007')
			.mockReturnValueOnce('00008')
			.mockReturnValueOnce('00007')
			.mockReturnValueOnce('00009');
		const earlier = stepping.createId();
		vi.setSystemTime(T1 + 1);
		const later = stepping.createId();
		vi.setSystemTime(T1);
		const returned = stepping.createId();
		expect.soft(new Set([earlier, later, returned]).size).toBe(3);

		vi.resetModules();
		const burst = await import('tools/id');
		let draws = 0;
		suffix.mockReset().mockImplementation((): string => {
			// A synchronous retry loop cannot be interrupted by Vitest's timeout.
			if (draws >= suffixCount * 2) {
				throw new Error(
					'Suffix retries continued after the millisecond was exhausted',
				);
			}
			const value = draws % suffixCount;
			draws += 1;
			return String(value).padStart(5, '0');
		});
		expect(new Set(burst.createIds(suffixCount)).size).toBe(suffixCount);
		expect(burst.createId() / BigInt(suffixCount)).toBeGreaterThan(BigInt(T1));
	} finally {
		vi.doUnmock('nanoid');
		vi.resetModules();
		vi.useRealTimers();
	}
}, 10000);
