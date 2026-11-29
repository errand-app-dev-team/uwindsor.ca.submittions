import django.db.models.deletion
import django_mongodb_backend.fields
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('public_api', '0009_pricing_spec'),
    ]

    operations = [
        migrations.AlterField(model_name='topup', name='status', field=models.CharField(default='pending', max_length=12)),
        migrations.AddField(model_name='topup', name='provider', field=models.CharField(default='test', max_length=10)),
        migrations.AddField(model_name='topup', name='stripe_payment_intent', field=models.CharField(blank=True, db_index=True, max_length=80)),
        migrations.AddField(model_name='topup', name='card_brand', field=models.CharField(blank=True, max_length=20)),
        migrations.AddField(model_name='topup', name='card_last4', field=models.CharField(blank=True, max_length=4)),
        migrations.AddField(model_name='topup', name='failure_reason', field=models.CharField(blank=True, max_length=255)),
        migrations.AddField(model_name='topup', name='expires_at', field=models.DateTimeField(blank=True, null=True)),
        migrations.AddField(model_name='topup', name='paid_at', field=models.DateTimeField(blank=True, null=True)),
        migrations.CreateModel(
            name='TopUpEvent',
            fields=[
                ('id', django_mongodb_backend.fields.ObjectIdAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('kind', models.CharField(max_length=30)),
                ('text', models.CharField(max_length=300)),
                ('source', models.CharField(default='server', max_length=10)),
                ('stripe_event_id', models.CharField(blank=True, db_index=True, max_length=80)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('top_up', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='events', to='public_api.topup')),
            ],
            options={'db_table': 'wallet_topup_events', 'ordering': ['created_at']},
        ),
    ]
