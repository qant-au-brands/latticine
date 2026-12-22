import {cleanup} from '@testing-library/react';
import {afterEach} from 'vitest';

// For the tests that render a component. Each such file is a .test.tsx and starts with
// "// @vitest-environment jsdom", which gives it a page; the other tests have none.
// What one test rendered is taken down before the next.
afterEach(cleanup);

export {act, fireEvent, render, screen, within} from '@testing-library/react';
export {default as userEvent} from '@testing-library/user-event';
