import { customAlphabet } from 'nanoid';

const suffix = customAlphabet('0123456789', 5);

// Scale that holds the 5 random digits (ES2017 target: BigInt(100000), not 100000n).
const SUFFIX_SCALE = BigInt(100000);

let lastMillisecond: number | undefined;
const issuedSuffixes = new Set<string>();

// Date.now() (not Luxon) here by approved exception to AGENTS.md's Date rule:
// 13-digit epoch ms + 5 random digits = an 18-digit bigint that fits int64.
// The 13-digit epoch width holds until the year 2286.
// shortcut: unique per process only, multi-instance needs a node id
export const createId = (): bigint => {
	const millisecond = Date.now();
	if (millisecond !== lastMillisecond) {
		lastMillisecond = millisecond;
		issuedSuffixes.clear();
	}

	let candidate = suffix();
	while (issuedSuffixes.has(candidate)) {
		candidate = suffix();
	}
	issuedSuffixes.add(candidate);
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
