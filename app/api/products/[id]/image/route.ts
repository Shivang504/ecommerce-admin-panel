import { NextRequest, NextResponse } from 'next/server';

/**
 * Order/product UIs store relative `/api/products/:id/image` paths.
 * Admin panel does not host product media — proxy to the public shop origin.
 */
function shopOrigin() {
  return (process.env.NEXT_PUBLIC_SHOP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://www.tryvvo.com').replace(
    /\/$/,
    ''
  );
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || !/^[a-f\d]{24}$/i.test(id)) {
    return NextResponse.json({ error: 'Invalid product id' }, { status: 400 });
  }

  const target = new URL(`/api/products/${encodeURIComponent(id)}/image`, shopOrigin());
  request.nextUrl.searchParams.forEach((value, key) => {
    target.searchParams.set(key, value);
  });

  return NextResponse.redirect(target, 307);
}
