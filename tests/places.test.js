import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMapsLink, mapsUrl } from '../js/places.js';

test('Apple Maps links pasted into the place box', () => {
  assert.equal(parseMapsLink('Starbucks downtown'), null);
  const a = parseMapsLink('https://maps.apple.com/?address=12%20Main%20St,%20Exton,%20PA&ll=40.02,-75.51&q=Starbucks');
  assert.equal(a.name, 'Starbucks'); assert.equal(a.geo.lat, 40.02); assert.equal(a.geo.lon, -75.51);
  const b = parseMapsLink('https://maps.apple.com/place?coordinate=39.95,-75.16&name=City%20Hall&address=Philadelphia');
  assert.equal(b.name, 'City Hall'); assert.equal(b.geo.lat, 39.95);
  const c = parseMapsLink('Blue Bottle Coffee\nhttps://maps.apple/p/AbCdEf123');
  assert.equal(c.name, 'Blue Bottle Coffee'); assert.equal(c.geo.url, 'https://maps.apple/p/AbCdEf123');
  assert.equal(mapsUrl(c.name, c.geo), 'https://maps.apple/p/AbCdEf123');
  assert.equal(parseMapsLink('https://maps.apple/p/Xy', 'Gym').name, 'Gym');
  assert.equal(mapsUrl('Gym', null), 'https://maps.apple.com/?q=Gym');
});
