export function getAllowedFrontendOrigins(config) {
  return config.frontendOrigins || [config.frontendUrl];
}

export function isAllowedFrontendOrigin(config, origin) {
  return getAllowedFrontendOrigins(config).includes(origin);
}
