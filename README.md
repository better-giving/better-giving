# better-giving

Host a donation page for your nonprofit or embed a form on your website. Accept gifts through Stripe, PayPal and NOWPayments, or use Chariot for grants paid directly by donor-advised funds. Better Giving charges no platform fee.

Your team can manage campaigns, forms, gifts, donors, receipts and books at `/admin`.

## Project status

Only the [newest release](https://github.com/better-giving/better-giving/releases) gets [security fixes](SECURITY.md).

## Run it

You need Docker with Compose. From the repository root, copy the example configuration.

```sh
cp .env.example .env
```

Set `ADMIN_PASSWORD` (at least 12 characters) and `BETTER_AUTH_SECRET` in `.env`. The app needs both to start. See [`.env.example`](.env.example) for commands to generate them.

Build the image, create the database tables and start the app.

```sh
docker compose build
docker compose run --rm migrate
docker compose up -d
```

Sign in at [localhost:3000/login](http://localhost:3000/login) as `admin` with the password you set in `.env`. If you set `BETTER_GIVING_PORT`, use that port instead of 3000.

Before you activate a form, enter your nonprofit’s registered name and EIN under **Organization**. [Set up a payment processor](docs/configuration.md#payments) and enable payment notifications for each processor you configure.

## Documentation

- [Configure email, payment processors and your organization](docs/configuration.md)
- [Deploy, back up and upgrade your site](DEPLOY.md)
- [Embed a form](docs/embed.md)
- [Architecture](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)
- [Privacy](docs/privacy.md)
- [Content policy](docs/content-policy.md)

## License

MIT. See [`LICENSE`](LICENSE). Fork it, host it, change it, sell it. Stewarded by Better Giving. You run your own instance. MIT grants no right to the Better Giving name or mark.
