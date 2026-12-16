// A small way to describe the shape of a value and to check a value against it. The messages and records of
// protocol.js are written with it. A refusal names the field and says what belongs there, never what was found.
// No import but ids.js, so both the room and the bridge can use it.
import { PREFIX, isId, isPos, isRot, isSize, isTime } from './ids.js';

const make = (description) => Object.freeze(description);

/** A field that may be left out. @param {*} shape @returns {object} */
export const optional = (shape) => make({ kind: 'optional', shape });
/** A value that may also be `null`. @param {*} shape @returns {object} */
export const nullable = (shape) => make({ kind: 'nullable', shape });
/** One of the listed values. @param {...(string|number|boolean)} values @returns {object} */
export const oneOf = (...values) => make({ kind: 'oneOf', values: Object.freeze([...values]) });
/** A list whose every entry fits the shape. @param {*} shape @returns {object} */
export const listOf = (shape) => make({ kind: 'listOf', shape });
/** A plain object with exactly the listed fields. @param {Record<string, *>} map field name to shape @returns {object} */
export const fields = (map) => make({ kind: 'fields', map });
/** A value that fits any one of the shapes. @param {...*} shapes @returns {object} */
export const either = (...shapes) => make({ kind: 'either', shapes: Object.freeze([...shapes]) });

const WORDS = {
  string: ['a text', (v) => typeof v === 'string'],
  number: ['a number', (v) => typeof v === 'number' && Number.isFinite(v)],
  int: ['a whole number', (v) => Number.isInteger(v)],
  bool: ['true or false', (v) => typeof v === 'boolean'],
  time: ['a time in UTC', isTime],
  pos: ['a place of three numbers', isPos],
  rot: ['a turn of four numbers', isRot],
  size: ['a size of two numbers above zero', isSize],
  object: ['a group of fields', (v) => isPlain(v)],
  any: ['a value', (v) => v !== undefined],
};

const isPlain = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

const idKind = (shape) => {
  const kind = typeof shape === 'string' && shape.startsWith('id:') ? shape.slice(3) : null;
  if (kind !== null && !Object.hasOwn(PREFIX, kind)) throw new TypeError('The kind of id in the shape is not known.');
  return kind;
};

/**
 * What belongs where a shape stands, in plain words.
 * @param {*} shape
 * @returns {string}
 */
function wantOf(shape) {
  if (typeof shape === 'string') {
    const kind = idKind(shape);
    if (kind !== null) return `an id that starts with ${PREFIX[kind]}`;
    if (!Object.hasOwn(WORDS, shape)) throw new TypeError('The word in the shape is not known.');
    return WORDS[shape][0];
  }
  switch (shape.kind) {
    case 'optional': return wantOf(shape.shape);
    case 'nullable': return `${wantOf(shape.shape)} or nothing`;
    case 'oneOf': return `one of: ${shape.values.join(', ')}`;
    case 'listOf': return 'a list';
    case 'fields': return 'a group of fields';
    case 'either': return shape.shapes.map(wantOf).join(' or ');
    default: throw new TypeError('The shape is not known.');
  }
}

const join = (path, key) => (path === '' ? key : `${path}.${key}`);

/**
 * Checks a value against a shape.
 * @param {unknown} value
 * @param {*} shape
 * @param {string} [path] the name of the field from the top, such as `placement.pos` or `rooms[2].name`
 * @returns {null | { path: string, problem: 'missing' | 'extra' | 'kind', want: string }} null when the value fits
 */
export function check(value, shape, path = '') {
  const kind = (want = wantOf(shape)) => ({ path, problem: 'kind', want });
  if (typeof shape === 'string') {
    const id = idKind(shape);
    if (id !== null) return isId(value, id) ? null : kind();
    if (!Object.hasOwn(WORDS, shape)) throw new TypeError('The word in the shape is not known.');
    return WORDS[shape][1](value) ? null : kind();
  }
  switch (shape.kind) {
    case 'optional': return value === undefined ? null : check(value, shape.shape, path);
    case 'nullable': {
      if (value === null) return null;
      const inner = check(value, shape.shape, path);
      return inner && inner.path === path && inner.problem === 'kind' ? kind() : inner;
    }
    case 'oneOf': return shape.values.includes(value) ? null : kind();
    case 'listOf': {
      if (!Array.isArray(value)) return kind();
      for (let i = 0; i < value.length; i++) {
        const problem = check(value[i], shape.shape, `${path}[${i}]`);
        if (problem) return problem;
      }
      return null;
    }
    case 'fields': {
      if (!isPlain(value)) return kind();
      for (const [key, inner] of Object.entries(shape.map)) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          if (inner.kind === 'optional') continue;
          return { path: join(path, key), problem: 'missing', want: wantOf(inner) };
        }
        const problem = check(value[key], inner, join(path, key));
        if (problem) return problem;
      }
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(shape.map, key)) return { path: join(path, key), problem: 'extra', want: 'no such field' };
      }
      return null;
    }
    case 'either': return shape.shapes.some((one) => check(value, one, path) === null) ? null : kind();
    default: throw new TypeError('The shape is not known.');
  }
}
