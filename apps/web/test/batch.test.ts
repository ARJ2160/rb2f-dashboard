import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareBatch } from '../features/ingestion/batch';

test('duplicate report names retain a unique assignment and the original contents', async () => {
  const slots = ['a', 'b', 'c', 'skip'].map((key) => ({ key, reportType: key }));
  const { files, assignments } = prepareBatch('flipkart', slots, {
    a: new File(['first'], 'report.csv'),
    b: new File(['second'], 'c__report.csv'),
    c: new File(['third'], 'report.csv'),
  });
  assert.deepEqual(files.map((file) => file.name), ['report.csv', 'c__report.csv', 'c__c__report.csv']);
  assert.deepEqual(await Promise.all(files.map((file) => file.text())), ['first', 'second', 'third']);
  assert.deepEqual(assignments, files.map((file, index) => ({
    filename: file.name, marketplace: 'flipkart', reportType: slots[index]!.reportType,
  })));
});
