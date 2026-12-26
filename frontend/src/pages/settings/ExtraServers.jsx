import { useState } from 'react';
import { FormField } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { money } from './Plan';

const whole = (value, max) => Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));

/** Add server slots now (paid first, for the time left), and renew the plan with the number to keep. */
export default function ExtraServers({ plan, servers, interval, gstRate, busy, onBuy, onRenew }) {
  const [add, setAdd] = useState(1);
  const [keep, setKeep] = useState(servers.extra);
  const [paying, setPaying] = useState(false);
  const months = interval === 'annual' ? 10 : 1;
  const period = interval === 'annual' ? 'year' : 'month';
  const gst = gstRate > 0 ? ` + ${Math.round(gstRate * 100)}% GST` : '';
  const renewal = (plan.priceInrPaise + keep * plan.extraServerInrPaise) * months;

  return (
    <Card className="surface card-accent">
      <CardHeader>
        <CardTitle className="font-serif text-base">Servers and renewal</CardTitle>
        <CardDescription>
          {plan.name} includes {servers.included} servers. You have {servers.extra} extra. Each extra
          server costs {money(plan.extraServerInrPaise * months)} per {period}
          {gst}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {servers.canBuy && (
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              setPaying(true);
              await onBuy(add);
              setPaying(false);
            }}
          >
            <FormField label="Add servers">
              {(p) => (
                <Input {...p} type="number" min="1" max="500" required value={add} onChange={(e) => setAdd(whole(e.target.value, 500))} />
              )}
            </FormField>
            <Button type="submit" disabled={paying || add < 1}>
              Pay {money(servers.priceNow * add)}
              {gst}
            </Button>
            <p className="text-sm text-muted-foreground sm:pb-2">For the time left until your plan ends.</p>
          </form>
        )}
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            onRenew(keep);
          }}
        >
          <FormField label="Extra servers to keep">
            {(p) => (
              <Input {...p} type="number" min="0" max={servers.extra} required value={keep} onChange={(e) => setKeep(whole(e.target.value, servers.extra))} />
            )}
          </FormField>
          <Button type="submit" variant="outline" disabled={busy}>
            Renew for another {period}: {money(renewal)}
            {gst}
          </Button>
        </form>
        {keep < servers.extra && (
          <p className="text-sm text-muted-foreground">
            The removed slots stop as soon as you pay, and servers above the limit are paused. To keep
            them until your plan ends, renew on the last day.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
