import { useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { FormField } from '@/components/app';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useDo } from './api';

const post = (step) => (body) => api(`/auth/2fa/${step}`, { method: 'POST', body });

/** Two-step sign-in with an authenticator app. Optional, except for platform staff. */
export default function TwoStep({ user }) {
  const [setup, setSetup] = useState(null); // { secret, qr }
  const [codes, setCodes] = useState(null);
  const start = useDo(post('setup'));
  const enable = useDo(post('enable'), { success: 'Two-step sign-in is on.' });
  const disable = useDo(post('disable'), { success: 'Two-step sign-in is off.' });

  const submit = (mutation, onSuccess) => (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    mutation.mutate(Object.fromEntries(new FormData(form)), {
      onSuccess: async (result) => {
        form.reset();
        try {
          await onSuccess?.(result);
        } catch (error) {
          toast.error(error.message);
        }
      },
    });
  };
  const passwordField = (
    <FormField label="Your password" className="flex-1">
      {(p) => <Input {...p} name="password" type="password" required autoComplete="current-password" />}
    </FormField>
  );

  return (
    <Card className="surface card-accent">
      <CardHeader>
        <CardTitle className="font-serif text-base">Two-step sign-in</CardTitle>
        <CardDescription>
          Signing in asks for a code from an app on your phone (such as Google Authenticator), so a
          stolen password is not enough.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {user.twoStepRequired && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>Staff accounts must turn this on before using the admin area.</AlertDescription>
          </Alert>
        )}
        {codes && (
          <Alert role="status">
            <AlertTitle>Save these recovery codes now</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>Each works once if you lose your phone. They are not shown again.</p>
              <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
                {codes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {user.twoStep ? (
          <>
            <p className="text-sm">Two-step sign-in is <strong>on</strong>.</p>
            {!user.isPlatformAdmin && (
              <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submit(disable, () => setCodes(null))}>
                {passwordField}
                <FormField label="Code from the app" className="flex-1">
                  {(p) => <Input {...p} name="code" required maxLength={20} autoComplete="one-time-code" />}
                </FormField>
                <Button type="submit" variant="outline" disabled={disable.isPending}>
                  Turn off
                </Button>
              </form>
            )}
          </>
        ) : setup ? (
          <form
            className="space-y-3"
            onSubmit={submit(enable, (r) => {
              setCodes(r.recoveryCodes);
              setSetup(null);
            })}
          >
            <p className="text-sm">1. Scan this with your authenticator app.</p>
            <img src={setup.qr} alt="QR code for your authenticator app" width="180" height="180" className="rounded-md" />
            <p className="break-all text-sm text-muted-foreground">
              Cannot scan? Enter this key instead: <span className="font-mono">{setup.secret}</span>
            </p>
            <FormField label="2. Enter the 6-digit code it shows">
              {(p) => <Input {...p} name="code" inputMode="numeric" required maxLength={6} autoComplete="one-time-code" />}
            </FormField>
            <Button type="submit" disabled={enable.isPending}>
              Turn on
            </Button>
          </form>
        ) : (
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={submit(start, async (r) =>
              setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 360 }) }),
            )}
          >
            {passwordField}
            <Button type="submit" disabled={start.isPending}>
              Set up
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
