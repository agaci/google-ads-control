import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deMicros, ErroGoogleAds, lerFalha } from '@/lib/gads/api';
import { jwtDaConta } from '@/lib/gads/conta';
import { ajudaPara } from '@/lib/gads/diagnostico';
import { eAdminYourbox, papel } from '@/lib/auth/utilizadores';

describe('conta de serviço', () => {
  it('assina um JWT RS256 com o escopo da Google Ads', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwt = jwtDaConta({ project_id: 'p', client_email: 'sa@p.iam.gserviceaccount.com', private_key: pem }, 1000);
    const [c, corpo, assin] = jwt.split('.');
    expect(JSON.parse(Buffer.from(corpo, 'base64url').toString())).toEqual({
      iss: 'sa@p.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/adwords',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1000,
      exp: 4600,
    });
    expect(createVerify('RSA-SHA256').update(c + '.' + corpo).verify(publicKey, Buffer.from(assin, 'base64url'))).toBe(true);
  });
});

describe('erros da Google Ads API', () => {
  it('junta os códigos e as mensagens do GoogleAdsFailure', () => {
    const corpo = [
      {
        error: {
          code: 403,
          message: 'The caller does not have permission',
          status: 'PERMISSION_DENIED',
          details: [
            {
              '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure',
              errors: [{ errorCode: { authorizationError: 'USER_PERMISSION_DENIED' }, message: "User doesn't have permission to access customer." }],
            },
          ],
        },
      },
    ];
    const e = lerFalha(corpo, 403, 'rid-1');
    expect(e).toBeInstanceOf(ErroGoogleAds);
    expect(e.codigos).toEqual(['authorizationError.USER_PERMISSION_DENIED', 'PERMISSION_DENIED']);
    expect(e.message).toBe("User doesn't have permission to access customer.");
    expect(e.requestId).toBe('rid-1');
    expect(ajudaPara(e)).toMatch(/conta de serviço não tem acesso/);
  });

  it('API por activar', () => {
    const e = lerFalha({ error: { code: 403, message: 'Google Ads API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, 403, null);
    expect(ajudaPara(e)).toMatch(/não está activada/);
  });

  it('micros para euros', () => {
    expect(deMicros('85000000')).toBe(85);
    expect(deMicros(undefined)).toBe(0);
  });
});

describe('quem entra', () => {
  it('só administradores da Yourbox com a conta activa', () => {
    const base = { _id: 'a', profile: { companyProvider: 'Yourbox' } };
    expect(eAdminYourbox({ ...base, roles: { Master: ['Administrator'] } })).toBe(true);
    expect(eAdminYourbox({ ...base, roles: { Master: 'Administrator' } })).toBe(true);
    expect(eAdminYourbox({ ...base, roles: { Master: ['Operator'] } })).toBe(false);
    expect(eAdminYourbox({ _id: 'b', profile: { companyProvider: 'Outra' }, roles: { Master: ['Administrator'] } })).toBe(false);
    expect(eAdminYourbox({ _id: 'c', profile: { companyProvider: 'Yourbox', active: false }, roles: { Master: ['Administrator'] } })).toBe(false);
    expect(papel({ _id: 'd' })).toBe('');
  });
});
