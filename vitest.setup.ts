// Global setup for all Vitest projects.
// Keep this minimal: no global mocks, no console silencing (audit TST-01).
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
