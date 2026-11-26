// match.js — Node wrapper around the shared matcher (extension/core/match-core.js) + YAML loading.
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const core = require('./extension/core/match-core');

function loadYaml(file) {
  return yaml.load(fs.readFileSync(path.resolve(__dirname, file), 'utf8')) || {};
}

function loadMappings(file = 'mappings.yaml') {
  return core.buildMappings(loadYaml(file));
}

module.exports = { ...core, loadYaml, loadMappings };
