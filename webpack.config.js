const path = require("path");
const webpack = require("webpack");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const TerserPlugin = require("terser-webpack-plugin");

// Function to get canister IDs from .dfx folder
function getCanisterIds() {
  try {
    const network = process.env.DFX_NETWORK || "local";
    const canisterIdsJson = path.resolve(
      __dirname,
      ".dfx",
      network,
      "canister_ids.json"
    );
    const canisterIds = require(canisterIdsJson);
    return Object.entries(canisterIds).reduce((acc, [name, ids]) => {
      acc[name.toUpperCase() + "_CANISTER_ID"] = ids[network];
      return acc;
    }, {});
  } catch (error) {
    console.warn("Could not get canister IDs:", error.message);
    return {}; // Return empty object if file doesn't exist or fails
  }
}

const canisterEnvVariables = getCanisterIds();

const isDevelopment = process.env.NODE_ENV !== "production";

const frontend_entry = path.join(
  "src",
  "budget_tracker_frontend",
  "src",
  "main.ts" // TypeScript entry point
);

module.exports = {
  target: "web",
  mode: isDevelopment ? "development" : "production",
  entry: {
    index: frontend_entry, // Use main.ts as entry
  },
  devtool: isDevelopment ? "source-map" : false,
  optimization: {
    minimize: !isDevelopment,
    minimizer: [new TerserPlugin()],
  },
  resolve: {
    extensions: [".js", ".ts", ".json"],
    fallback: {
      path: require.resolve("path-browserify"), // Needed for some dependencies
      stream: require.resolve("stream-browserify"),
      buffer: require.resolve("buffer/"),
    },
  },
  output: {
    filename: "index.js",
    path: path.join(__dirname, "dist", "budget_tracker_frontend"),
  },
  module: {
    rules: [
      {
        test: /\.ts$/, // Rule for TypeScript files
        use: "ts-loader",
        exclude: /node_modules/,
      },
      {
        test: /\.css$/i, // Rule for CSS files
        use: ["style-loader", "css-loader"],
      },
      {
        test: /\.(png|svg|jpg|jpeg|gif)$/i, // Rule for image assets
        type: "asset/resource",
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: path.join(
        __dirname,
        "src",
        "budget_tracker_frontend",
        "src",
        "index.html"
      ),
      filename: "index.html",
      chunks: ["index"],
    }),
    new webpack.ProvidePlugin({
      Buffer: ["buffer", "Buffer"], // Provide Buffer globally
      process: "process/browser", // Provide process object
    }),
    new webpack.EnvironmentPlugin({
      NODE_ENV: "development", // Default NODE_ENV
      ...canisterEnvVariables, // Inject canister IDs as environment variables
    }),
  ],
  // proxy /api calls to port 4943 during development
  devServer: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4943", // Default local replica port
        changeOrigin: true,
        pathRewrite: {
          "^/api": "/api",
        },
      },
    },
    static: path.resolve(__dirname, "src", "budget_tracker_frontend", "assets"),
    hot: true,
    watchFiles: [path.resolve(__dirname, "src", "budget_tracker_frontend")],
    liveReload: true,
  },
};
