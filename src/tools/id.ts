import { customAlphabet } from 'nanoid';

const suffix = customAlphabet('0123456789', 5);

// Scale that holds the 5 random digits (ES2017 target: BigInt(100000), not 100000n).
const SUFFIX_COUNT = 100000;
const SUFFIX_SCALE = BigInt(SUFFIX_COUNT);

const RECENT_MILLISECONDS = 1024;
const suffixesByMillisecond = new Map<number, Set<string>>();

// Date.now() (not Luxon) here by approved exception to AGENTS.md's Date rule:
// 13-digit epoch ms + 5 random digits = an 18-digit bigint that fits int64.
// The 13-digit epoch width holds until the year 2286.
// shortcut: unique per process only, multi-instance needs a node id
export const createId = (): bigint => {
	let millisecond = Date.now();
	let issuedSuffixes = suffixesByMillisecond.get(millisecond);
	while (issuedSuffixes?.size === SUFFIX_COUNT) {
		millisecond += 1;
		issuedSuffixes = suffixesByMillisecond.get(millisecond);
	}
	issuedSuffixes ??= new Set<string>();

	let candidate = suffix();
	while (issuedSuffixes.has(candidate)) {
		candidate = suffix();
	}
	issuedSuffixes.add(candidate);

	// Keep the Map in order of most recent issuance for eviction.
	suffixesByMillisecond.delete(millisecond);
	suffixesByMillisecond.set(millisecond, issuedSuffixes);
	if (suffixesByMillisecond.size > RECENT_MILLISECONDS) {
		const oldest = suffixesByMillisecond.keys().next().value;
		if (oldest !== undefined) {
			suffixesByMillisecond.delete(oldest);
		}
	}
	return BigInt(millisecond) * SUFFIX_SCALE + BigInt(candidate);
};

// `count` distinct ids in no particular order; a repeated same-millisecond suffix
// is regenerated until the set holds `count` ids.
export const createIds = (count: number): bigint[] => {
	const ids = new Set<bigint>();
	while (ids.size < count) {
		ids.add(createId());
	}
	return Array.from(ids);
};
