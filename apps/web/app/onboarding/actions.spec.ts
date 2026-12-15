import { beforeEach, describe, expect, it, vi } from 'vitest';

const completeOnboarding = vi.fn();
vi.mock('@/lib/admin-api', () => ({
  adminApi: { completeOnboarding: (...a: unknown[]) => completeOnboarding(...a) },
}));

const redirectType = vi.fn();
const redirect = vi.fn((url: string) => {
  // Mirror Next's real behavior: redirect() throws, ending the action.
  throw new Error(`NEXT_REDIRECT:${url}`);
});
vi.mock('next/navigation', () => ({
  redirect: (url: string, type?: string) => {
    redirectType(type);
    return redirect(url);
  },
  unstable_rethrow: (e: unknown) => {
    throw e;
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const store = new Map<string, string>();
const cookieJar = {
  get: vi.fn((name: string) => (store.has(name) ? { name, value: store.get(name)! } : undefined)),
  set: vi.fn(),
  delete: vi.fn((name: string) => store.delete(name)),
};
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => cookieJar) }));

import { completeOnboardingAction } from './actions';

const finish = () => completeOnboardingAction({ template: 'blank' });

/**
 * The wizard is the last stop of the return path (lib/return-path.ts): a parked
 * destination beats the editor of the form it just made, and is spent here.
 */
describe('completeOnboardingAction, the parked destination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    completeOnboarding.mockResolvedValue({ formId: 'f1' });
  });

  it('ends on the new form when nothing was parked', async () => {
    await expect(finish()).rejects.toThrow('NEXT_REDIRECT:/admin/forms/f1/edit?tour=1');
  });

  it('ends on the home and its chat with Dapti when the first form is left to the chat', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: null });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat' })).rejects.toThrow(
      'NEXT_REDIRECT:/admin?start=chat',
    );
    expect(completeOnboarding).toHaveBeenCalledWith({ template: 'blank', start: 'chat' });
  });

  it('carries the use case to the home, where it starts Dapti onboarding script', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: null });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'application' })).rejects.toThrow(
      'NEXT_REDIRECT:/admin?start=chat&use_case=application',
    );
  });

  it('opens the home on the demo draft the API built (`demo=`)', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: null, demoFormId: 'demo-1' });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'other' })).rejects.toThrow(
      /^NEXT_REDIRECT:\/admin\?start=chat&use_case=other&demo=demo-1$/,
    );
  });

  it('names the demo without a use case too', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: null, demoFormId: 'demo-1' });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat' })).rejects.toThrow(
      /^NEXT_REDIRECT:\/admin\?start=chat&demo=demo-1$/,
    );
  });

  it('sends a double-submit to the same demo', async () => {
    completeOnboarding.mockResolvedValue({ completed: false, formId: null, demoFormId: 'demo-1' });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'leads' })).rejects.toThrow(
      /^NEXT_REDIRECT:\/admin\?start=chat&use_case=leads&demo=demo-1$/,
    );
  });

  it('adds no demo when the API made none (an older API, a failed create)', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: null, demoFormId: null });
    await expect(completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'leads' })).rejects.toThrow(
      /^NEXT_REDIRECT:\/admin\?start=chat&use_case=leads$/,
    );
  });

  it('keeps the template path on the builder, demo or not', async () => {
    completeOnboarding.mockResolvedValue({ completed: true, formId: 'f1' });
    await expect(completeOnboardingAction({ template: 'lead-qualifier', useCase: 'leads' })).rejects.toThrow(
      /^NEXT_REDIRECT:\/admin\/forms\/f1\/edit\?tour=1$/,
    );
  });

  describe('a chat signup on its way to another destination (`next`)', () => {
    beforeEach(() => completeOnboarding.mockResolvedValue({ completed: true, formId: null, demoFormId: null }));

    it('asks the API for no demo and lands on the destination (the landing\'s «Connect your agent»)', async () => {
      store.set('quill_next', '/admin/developers/keys');
      await expect(completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'leads' })).rejects.toThrow(
        /^NEXT_REDIRECT:\/admin\/developers\/keys$/,
      );
      expect(completeOnboarding).toHaveBeenCalledWith({ template: 'blank', start: 'chat', useCase: 'leads', demo: false });
    });

    it('still asks for the demo when nothing was parked', async () => {
      await expect(completeOnboardingAction({ template: 'blank', start: 'chat' })).rejects.toThrow('NEXT_REDIRECT');
      expect(completeOnboarding.mock.calls[0]?.[0]).not.toHaveProperty('demo');
    });

    it('leaves the hub flow alone: it builds no demo of its own', async () => {
      store.set('quill_next', '/admin/playbooks/hook-de-dolor');
      await expect(
        completeOnboardingAction({ template: 'blank', start: 'chat', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT');
      expect(completeOnboarding.mock.calls[0]?.[0]).not.toHaveProperty('demo');
    });

    it('leaves the template path alone', async () => {
      store.set('quill_next', '/admin/developers/keys');
      completeOnboarding.mockResolvedValue({ completed: true, formId: 'f1' });
      await expect(completeOnboardingAction({ template: 'lead-qualifier' })).rejects.toThrow('NEXT_REDIRECT');
      expect(completeOnboarding.mock.calls[0]?.[0]).not.toHaveProperty('demo');
    });
  });

  describe('a signup from the resource hub (the hub flow)', () => {
    beforeEach(() => completeOnboarding.mockResolvedValue({ completed: true, formId: null }));

    it('that chose Dapti lands on the Dapti home with the resource hub script, not on the playbook', async () => {
      store.set('quill_next', '/admin/playbooks/hook-de-dolor?lang=en');
      await expect(
        completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'leads', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin?start=chat&flow=recursos&guide=hook-de-dolor&use_case=leads');
      // Spent: the playbook is still emailed (the completion names it) and the script links to it.
      expect(cookieJar.delete).toHaveBeenCalledWith('quill_next');
      expect(completeOnboarding).toHaveBeenCalledWith(expect.objectContaining({ flow: 'hub', playbook: 'hook-de-dolor' }));
    });

    it('that asked for the PDF on the landing keeps asking for it on the Dapti home', async () => {
      store.set('quill_next', '/admin/playbooks/hook-de-dolor?lang=es&pdf=1');
      await expect(
        completeOnboardingAction({ template: 'blank', start: 'chat', useCase: 'leads', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin?start=chat&flow=recursos&guide=hook-de-dolor&use_case=leads&pdf=1');
    });

    it('that picked a template with the PDF asked for lands on the playbook, which downloads it', async () => {
      completeOnboarding.mockResolvedValue({ formId: 'f1' });
      store.set('quill_next', '/admin/playbooks/hook-de-dolor?lang=es&pdf=1');
      await expect(
        completeOnboardingAction({ template: 'lead-qualifier', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin/playbooks/hook-de-dolor?lang=es&pdf=1');
    });

    it('without a use case still gets the script', async () => {
      store.set('quill_next', '/admin/playbooks/hook-de-dolor');
      await expect(
        completeOnboardingAction({ template: 'blank', start: 'chat', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin?start=chat&flow=recursos&guide=hook-de-dolor');
    });

    it('that picked a template still lands on the playbook, as before', async () => {
      completeOnboarding.mockResolvedValue({ formId: 'f1' });
      store.set('quill_next', '/admin/playbooks/hook-de-dolor');
      await expect(
        completeOnboardingAction({ template: 'lead-qualifier', flow: 'hub', playbook: 'hook-de-dolor' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin/playbooks/hook-de-dolor');
    });

    it('naming another playbook than the parked one keeps the parked destination', async () => {
      store.set('quill_next', '/admin/playbooks/hook-de-dolor');
      await expect(
        completeOnboardingAction({ template: 'blank', start: 'chat', flow: 'hub', playbook: 'otra-guia' }),
      ).rejects.toThrow('NEXT_REDIRECT:/admin/playbooks/hook-de-dolor');
    });
  });

  it('ends on a playbook with the reader language, query kept, and spends the cookie', async () => {
    store.set('quill_next', '/admin/playbooks/guia-de-calificacion?lang=en');

    await expect(finish()).rejects.toThrow('NEXT_REDIRECT:/admin/playbooks/guia-de-calificacion?lang=en');
    expect(cookieJar.delete).toHaveBeenCalledWith('quill_next');
  });

  it.each(['?pdf=1', '?lang=es&pdf=1', '?lang=en&pdf=1'])(
    'ends on a playbook asking for its PDF (%s), and spends the cookie',
    async (query) => {
      store.set('quill_next', `/admin/playbooks/guia-de-calificacion${query}`);

      await expect(finish()).rejects.toThrow(`NEXT_REDIRECT:/admin/playbooks/guia-de-calificacion${query}`);
      expect(cookieJar.delete).toHaveBeenCalledWith('quill_next');
    },
  );

  it.each([
    '/admin/playbooks/x?lang=fr',
    '/admin/forms?lang=en',
    '/admin/playbooks/x?lang=en&x=1',
    '/admin/playbooks?pdf=1',
    '/admin/playbooks/x?pdf=1&lang=en',
  ])(
    'ignores a refused destination (%s) and ends on the new form',
    async (next) => {
      store.set('quill_next', next);

      await expect(finish()).rejects.toThrow('NEXT_REDIRECT:/admin/forms/f1/edit?tour=1');
    },
  );
});

describe('where the redirect lands in the history', () => {
  it("takes the wizard's place, so the browser's back does not return to it", async () => {
    completeOnboarding.mockResolvedValueOnce({ formId: null });
    await expect(finish()).rejects.toThrow('NEXT_REDIRECT:');
    expect(redirectType).toHaveBeenLastCalledWith('replace');
  });
});
