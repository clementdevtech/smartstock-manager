import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";

const reactRecommended = react.configs.flat.recommended;
const jsxRuntime = react.configs.flat["jsx-runtime"];

export default [
  {
    ignores: ["dist/**", "public/scanner-assets/**"],
  },
  {
    ...js.configs.recommended,
    ...reactRecommended,
    ...jsxRuntime,
    files: ["**/*.{js,jsx}"],
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      ...reactRecommended.languageOptions,
      ...jsxRuntime.languageOptions,
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
        ...globals.worker,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      ...reactRecommended.rules,
      ...jsxRuntime.rules,
      "react/prop-types": "off",
    },
  },
];
