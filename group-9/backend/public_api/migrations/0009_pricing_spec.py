import django_mongodb_backend.fields
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('public_api', '0008_maps_and_driver_app'),
    ]

    operations = [
        migrations.AddField(
            model_name='errand',
            name='aerrander_payout_cents',
            field=models.IntegerField(default=0),
        ),
        migrations.CreateModel(
            name='PricingSettings',
            fields=[
                ('id', django_mongodb_backend.fields.ObjectIdAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('name', models.CharField(default='current', max_length=20, unique=True)),
                ('values', models.JSONField(default=dict)),
                ('updated_by', models.CharField(blank=True, max_length=150)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
            options={
                'db_table': 'pricing_settings',
            },
        ),
    ]
