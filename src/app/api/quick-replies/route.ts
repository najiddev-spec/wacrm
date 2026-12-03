import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// Quick replies — reusable snippets (plain text or a saved interactive
// message) shared across the account. GET lists; POST creates. Mirrors
// the automations route: RLS-scoped read via the user client, service-
// role write after an explicit role check.

export async function GET() {
  try {
    const { supabase } = await getCurrentAccount()
    // RLS (quick_replies_select) scopes to the caller's account.
    const { data, error } = await supabase
      .from('quick_replies')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ quick_replies: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const kind = body.kind === 'interactive' ? 'interactive' : 'text'
  if (!title) {
    return NextResponse.json({ error: t('quickReplies.titleRequired') }, { status: 400 })
  }

  let content_text: string | null = null
  let interactive_payload: unknown = null
  let image_path: string | null = null
  let image_name: string | null = null

  if (kind === 'interactive') {
    const result = validateInteractivePayload(body.interactive_payload)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    interactive_payload = body.interactive_payload
  } else {
    const text = typeof body.content_text === 'string' ? body.content_text : ''
    const requestedPath = typeof body.image_path === 'string' ? body.image_path : ''
    const prefix = `account-${ctx.accountId}/quick-replies/`
    if (requestedPath && (!requestedPath.startsWith(prefix) || requestedPath.length <= prefix.length || requestedPath.includes('..') || requestedPath.includes('\\') || requestedPath.slice(prefix.length).includes('/'))) {
      return NextResponse.json({ error: t('quickReplies.imageInvalid') }, { status: 400 })
    }
    if (!text.trim() && !requestedPath) {
      return NextResponse.json(
        { error: t('quickReplies.contentTextRequired') },
        { status: 400 },
      )
    }
    content_text = text.trim() ? text : null
    image_path = requestedPath || null
    image_name = typeof body.image_name === 'string' ? body.image_name.slice(0, 255) : null
  }

  const admin = supabaseAdmin()
  const image_url = image_path
    ? admin.storage.from('chat-media').getPublicUrl(image_path).data.publicUrl
    : null

  const { data, error } = await admin
    .from('quick_replies')
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      title,
      kind,
      content_text,
      interactive_payload,
      image_path,
      image_name,
      image_url,
    })
    .select()
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ quick_reply: data }, { status: 201 })
}
