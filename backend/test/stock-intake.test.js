import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { StockIntake } from '../src/models.js';

test('stock intake records reference a product and validate positive quantities and source', async () => {
  const record = new StockIntake({
    productId: new mongoose.Types.ObjectId(),
    qty: 6,
    source: 'purchase',
  });

  await record.validate();
  assert.equal(StockIntake.schema.path('productId').options.ref, 'Product');
  assert.equal(record.qty, 6);
  assert.equal(record.source, 'purchase');
  await assert.rejects(new StockIntake({
    productId: new mongoose.Types.ObjectId(),
    qty: 0,
    source: 'purchase',
  }).validate());
});
