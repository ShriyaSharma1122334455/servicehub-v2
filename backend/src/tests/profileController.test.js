/**
 * @fileoverview Input rules for PUT /api/users/me (userController.js). Pure
 * functions and the zod schema, so no database needed. The endpoint itself is
 * tested against the database in profile.integration.test.js.
 */
import { normalizeUsPhone, ageOn, updateMeSchema } from '../controllers/userController.js';

describe('normalizeUsPhone', () => {
  it.each([
    ['(973) 555-0123', '+19735550123'],
    ['973-555-0123', '+19735550123'],
    ['973.555.0123', '+19735550123'],
    ['+1 973 555 0123', '+19735550123'],
    ['1-973-555-0123', '+19735550123'],
  ])('%s → %s', (raw, e164) => {
    expect(normalizeUsPhone(raw)).toBe(e164);
  });

  it.each(['555-0123', '+44 20 7946 0958', '2973-555-0123', 'call me'])('rejects %s', (raw) => {
    expect(normalizeUsPhone(raw)).toBeNull();
  });
});

describe('ageOn', () => {
  const today = new Date('2026-12-19T12:00:00Z');
  it('counts whole years', () => {
    expect(ageOn('2008-12-19', today)).toBe(18);   // birthday today
    expect(ageOn('2008-12-20', today)).toBe(17);   // birthday tomorrow
    expect(ageOn('1990-01-01', today)).toBe(36);
  });
});

describe('updateMeSchema', () => {
  const ok = (body) => updateMeSchema.safeParse(body);
  const fieldsOf = (body) => ok(body).error.issues.map((i) => i.path[0] ?? i.code);

  it('accepts a normal update and stores the phone in E.164', () => {
    const r = ok({ full_name: "  Maya O'Brien-Chen ", phone: '(973) 555-0123', dob: '1990-05-01' });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ full_name: "Maya O'Brien-Chen", phone: '+19735550123', dob: '1990-05-01' });
  });

  it('accepts names with accents', () => {
    expect(ok({ full_name: 'José Núñez' }).success).toBe(true);
  });

  it('an empty string clears an optional field', () => {
    expect(ok({ phone: '', dob: '', description: '' }).data).toEqual({ phone: null, dob: null, description: null });
  });

  it('rejects a short or odd name, a bad phone and an under-18 birthday', () => {
    expect(fieldsOf({ full_name: 'M' })).toEqual(['full_name']);
    expect(fieldsOf({ full_name: 'Maya <script>' })).toEqual(['full_name']);
    expect(fieldsOf({ phone: '555-0123' })).toEqual(['phone']);
    expect(fieldsOf({ dob: '2015-01-01' })).toEqual(['dob']);
    expect(fieldsOf({ dob: '01/05/1990' })).toEqual(['dob']);
    expect(fieldsOf({ dob: '1990-02-31' })).toEqual(['dob']);   // not a real day
    expect(fieldsOf({ dob: '1850-01-01' })).toEqual(['dob']);
  });

  it('rejects provider fields out of range', () => {
    expect(fieldsOf({ years_experience: 81 })).toEqual(['years_experience']);
    expect(fieldsOf({ business_name: 'X' })).toEqual(['business_name']);
    expect(fieldsOf({ description: 'x'.repeat(1001) })).toEqual(['description']);
  });

  it('refuses fields that are not editable here, like email or role', () => {
    const r = ok({ full_name: 'Maya Chen', email: 'new@example.com', role: 'admin' });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].code).toBe('unrecognized_keys');
  });
});
