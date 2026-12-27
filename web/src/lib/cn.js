// Joins class names. On its own, because it needs packages and the tests run without any installed.
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...x) => twMerge(clsx(x));
