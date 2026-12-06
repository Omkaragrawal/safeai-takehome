const config = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "scope-enum": [
      2,
      "always",
      [
        "src",
      ],
    ],
    "scope-empty": [1, "never"],
  },
};

export default config;