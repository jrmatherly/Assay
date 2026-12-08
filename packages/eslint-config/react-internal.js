import pluginReactHooks from "eslint-plugin-react-hooks";
import pluginReact from "eslint-plugin-react";
import globals from "globals";
import { config as baseConfig } from "./base.js";

/**
 * @type {import("eslint").Linter.Config[]}
 */
export const config = [
  ...baseConfig,
  {
    ...pluginReact.configs.flat.recommended,
    languageOptions: {
      ...pluginReact.configs.flat.recommended.languageOptions,
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    plugins: {
      "react-hooks": pluginReactHooks,
    },
    settings: { react: { version: "detect" } },
    rules: {
      ...pluginReactHooks.configs["recommended-latest"].rules,
      // Off until it can be tested: its 29 findings sit in pages without unit
      // tests. Reopen when a bug traces to a cascading effect render, the
      // signed-in browser checks return, or the React Compiler is tried.
      "react-hooks/set-state-in-effect": "off",
      "react/react-in-jsx-scope": "off",
    },
  },
];
