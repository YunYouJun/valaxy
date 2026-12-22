# Redeploy the EdgeOne mirrors

Use [EdgeOne mirrors](https://github.com/YunYouJun/valaxy/actions/workflows/edgeone.yml) on `main` to rebuild a published release after a failed deployment. Select **Run workflow** and enter a version, or run the following command from the repository.

```sh
gh workflow run edgeone.yml --ref main -f version=1.7.1
```

Both `1.7.1` and `v1.7.1` select the tagged commit. **Selecting an older version rolls back both production mirrors.** The tag must have a published GitHub Release and point to a commit in the history of `main`. Automatic releases use the same workflow and skip superseded tags. Neither path in this workflow publishes npm packages or changes tags.

The `edgeone-production` environment needs the `EDGEONE_PAGES_API_TOKEN` secret and deployment rules for the `main` branch and `v*` tags. Keep the token out of workflow inputs and logs.

Check the two `Verified` lines in the run and the generator version on [the docs](https://valaxy.yunyoujun.cn/) and [Yun](https://yun.valaxy.yunyoujun.cn/). The CLI can report an invalid token when its project lookup times out. Repeated failures warrant checking both API connectivity and the environment secret. A 522 after `Deploy Success` can occur while fetching the preview URL. The job still requires the production site to serve the requested version.
