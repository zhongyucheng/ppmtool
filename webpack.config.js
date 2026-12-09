const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');

/**
 * Webpack config exported as a function to receive --env from CLI.
 * Usage:
 *   webpack                          -> development
 *   webpack --env production         -> production
 *   webpack --mode production        -> production (via argv.mode)
 */
module.exports = (env = {}, argv = {}) => {
  const isProduction = env.production || argv.mode === 'production';

  /** @type {import('webpack').Configuration} */
  const extensionConfig = {
    name: 'extension',
    target: 'node',
    mode: isProduction ? 'production' : 'development',
    entry: './src/extension.ts',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'extension.js',
      libraryTarget: 'commonjs2',
      devtoolModuleFilenameTemplate: '../[resource-path]'
    },
    externals: {
      vscode: 'commonjs vscode'
    },
    resolve: {
      extensions: ['.ts', '.js']
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: [{ loader: 'ts-loader' }]
        }
      ]
    },
    plugins: [
      new CopyWebpackPlugin({
        patterns: [
          { from: 'src/webview/styles.css', to: 'webview/styles.css' },
          { from: 'pkg/ppm_parser.js', to: 'pkg/ppm_parser.js' },
          { from: 'pkg/ppm_parser_bg.wasm', to: 'pkg/ppm_parser_bg.wasm' }
        ]
      })
    ],
    // Dev: full source-map for breakpoint debugging; Prod: hidden source-map
    devtool: isProduction ? 'hidden-source-map' : 'source-map',
    infrastructureLogging: { level: 'log' }
  };

  /** @type {import('webpack').Configuration} */
  const webviewConfig = {
    name: 'webview',
    target: 'web',
    mode: isProduction ? 'production' : 'development',
    entry: { main: './src/webview/main.ts', worker: './src/webview/worker.ts' },
    output: {
      path: path.resolve(__dirname, 'dist', 'webview'),
      filename: '[name].js',
      libraryTarget: 'module'
    },
    experiments: {
      outputModule: true
    },
    resolve: {
      extensions: ['.ts', '.js']
    },
    module: {
      // The webview passes WASM bytes explicitly; do not emit an inferred URL from the generated binding.
      parser: { javascript: { url: false } },
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: [
            {
              loader: 'ts-loader',
              options: {
                configFile: path.resolve(__dirname, 'src', 'webview', 'tsconfig.json')
              }
            }
          ]
        }
      ]
    },
    // Dev: full source-map; Prod: hidden source-map
    devtool: isProduction ? 'hidden-source-map' : 'source-map'
  };

  return [extensionConfig, webviewConfig];
};
