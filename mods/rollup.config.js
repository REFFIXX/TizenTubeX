import { string } from 'rollup-plugin-string';
import terser from '@rollup/plugin-terser';
import getBabelOutputPlugin from '@rollup/plugin-babel';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import replace from '@rollup/plugin-replace';
import json from '@rollup/plugin-json';

const TRANSLATION_FILE = /translations[\\/]resources[\\/][^\\/]+\.json$/;

// Emit translations as JSON strings so the TV parses one language at startup instead of all of them.
const lazyTranslations = {
    name: 'lazy-translations',
    transform(code, id) {
        if (!TRANSLATION_FILE.test(id)) return null;
        const text = JSON.stringify(JSON.parse(code));
        return { code: `export default ${JSON.stringify(text)};`, map: { mappings: '' } };
    }
};

export default {
    input: "userScript.js",
    output: { file: "../dist/userScript.js", format: "iife" },
    plugins: [
        lazyTranslations,
        json({ exclude: TRANSLATION_FILE }),
        string({
            include: "**/*.css",
        }),
        nodeResolve({
            browser: true,
            preferBuiltins: false,
        }),
        commonjs({
            include: [/node_modules/, /mods/],
            transformMixedEsModules: true,
        }),
        getBabelOutputPlugin({
            babelHelpers: 'bundled',
            presets: [
                ['@babel/preset-env', {
                    targets: 'Chrome 47',
                }],
            ],
        }),
        terser({
            ecma: '5',
            mangle: true,
        }),
        replace({
            '\uFFFF': '\u0000',
        })
    ]
};