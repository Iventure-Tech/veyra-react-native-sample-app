// react-native-permissions binds its native module when it is imported, and jest has no native side.
// The package ships a stand-in for tests; jest picks this file up for every import of the package.
module.exports = require('react-native-permissions/mock');
