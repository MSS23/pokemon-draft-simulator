import { MetadataRoute } from 'next'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { listedFormats } from '@/lib/seo/format-content'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // trim(): the production env value carries a trailing newline
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://draftpokemon.com').trim().replace(/\/$/, '')

  // Static pages
  const staticPages: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: `${baseUrl}/sign-in`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/sign-up`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/about`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/create-draft`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${baseUrl}/join-draft`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${baseUrl}/create-tournament`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/join-tournament`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/watch-drafts`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/terms`,
      lastModified: new Date(),
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/privacy`,
      lastModified: new Date(),
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/formats`,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    ...listedFormats().map((format) => ({
      url: `${baseUrl}/formats/${format.id}`,
      lastModified: new Date(),
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
    ...['/start-league', '/demo/pallet-town', '/vgc-draft'].map((path) => ({
      url: `${baseUrl}${path}`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
    {
      url: `${baseUrl}/mock-draft`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${baseUrl}/guides/how-to-run-a-pokemon-draft-league`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
  ]

  // Dynamic pages from database
  const dynamicPages: MetadataRoute.Sitemap = []

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (supabaseUrl && supabaseKey && supabaseUrl !== 'your-supabase-project-url') {
    try {
      const supabase = createClient<Database>(supabaseUrl, supabaseKey)

      // Only leagues whose parent draft is public; private league UUIDs act as capability URLs.
      const { data: leagues } = await supabase
        .from('leagues')
        .select('id, updated_at, drafts!inner(is_public)')
        .eq('drafts.is_public', true)
        .order('updated_at', { ascending: false })
        .limit(500)

      if (leagues) {
        for (const league of leagues) {
          dynamicPages.push({
            url: `${baseUrl}/league/${league.id}`,
            lastModified: new Date(league.updated_at || Date.now()),
            changeFrequency: 'weekly',
            priority: 0.6,
          })
        }
      }
    } catch {
      // Silently fail — static sitemap is still valid
    }
  }

  return [...staticPages, ...dynamicPages]
}
