import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            'diagnostics/**',
            'sessions/**',
            '.automation/**',
            'work/**',
            '.zcode/**',
            'scripts/tests/legacy-v4/**'
        ]
    },

    {
        files: ['**/*.{js,cjs,mjs,ts,cts,mts}'],
        extends: [js.configs.recommended, tseslint.configs.recommended],

        languageOptions: {
            ecmaVersion: 2022,
            globals: {
                ...globals.node
            }
        },

        rules: {
            '@typescript-eslint/no-explicit-any': ['warn', { fixToUnknown: false }],
            'prefer-arrow-callback': 'error',
            'no-empty': 'error',
            'preserve-caught-error': 'off'
        }
    },

    {
        files: ['scripts/main/manualLogin.js'],
        rules: {
            'no-empty': ['error', { allowEmptyCatch: true }]
        }
    },

    {
        files: ['scripts/**/*.cjs'],
        rules: {
            '@typescript-eslint/no-require-imports': 'off'
        }
    },

    {
        // 自动运行层要从日志里剥离 ANSI 颜色码并匹配历史文案，这两条规则不适用
        files: ['scripts/autorun/**/*.cjs'],
        rules: {
            'no-control-regex': 'off',
            'no-useless-escape': 'off'
        }
    },

    prettier
)
