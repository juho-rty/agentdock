const { withEntitlementsPlist } = require("expo/config-plugins");

// keepPush leaves aps-environment for builds whose App ID has the Push capability (TestFlight).
module.exports = function withoutIosPersonalTeamCapabilities(config, { keepPush = false } = {}) {
  return withEntitlementsPlist(config, (modConfig) => {
    if (!keepPush) delete modConfig.modResults["aps-environment"];
    delete modConfig.modResults["com.apple.developer.applesignin"];
    delete modConfig.modResults["com.apple.security.application-groups"];
    delete modConfig.modResults["com.apple.developer.associated-domains"];
    return modConfig;
  });
};
