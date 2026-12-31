const { getDefaultConfig } = require('expo/metro-config')
// Expo auto-detects the pnpm workspace (watchFolders + node_modules resolution), so no manual overrides are needed.
const config = getDefaultConfig(__dirname)

// A module runs when it is first used, not when the file that imports it does (React Native's own default; Expo has it off). Otherwise everything that Home's
// imports lead to would run before the first screen. What an import is only there for its effect (`import './x'`) still runs in its place.
const options = config.transformer.getTransformOptions
config.transformer.getTransformOptions = async (...args) => {
  const { transform, ...rest } = await options(...args)
  return {
    ...rest,
    transform: {
      ...transform,
      inlineRequires: true,
      // Used by every component, on every render: looked up once per file. The same list as React Native's.
      nonInlinedRequires: ['React', 'react', 'react/jsx-dev-runtime', 'react/jsx-runtime', 'react-compiler-runtime', 'react-native'],
    },
  }
}
module.exports = config
