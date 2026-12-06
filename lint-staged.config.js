const config = {
	'package.json': ['prettier --write', 'sort-package-json'],
	'*.{ts,tsx}': [
		'prettier --write',
		'eslint --max-warnings=0 --no-warn-ignored --fix',
	],
	'**/*.ts?(x)': () => 'tsc -p tsconfig.json',
	'!(package).{js,mjs,cjs,json,md,yml,yaml}': 'prettier --write',
};

export default config;
